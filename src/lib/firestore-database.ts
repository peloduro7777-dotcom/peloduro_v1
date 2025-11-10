// Firestore Database Service - Equivalente a sql-database.ts
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
  QueryConstraint,
  DocumentData,
  writeBatch,
} from 'firebase/firestore';
import { getFirestoreInstance, isFirebaseEnabled } from './firebase-config';

// Interfaces compatibles con tu sistema actual
export interface GradeRecord {
  id: string;
  testId: string;
  studentId: string;
  studentName: string;
  score: number;
  courseId: string | null;
  sectionId: string | null;
  subjectId: string | null;
  title: string;
  gradedAt: string; // ISO
  year: number;
  type: 'tarea' | 'prueba' | 'evaluacion';
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecord {
  id: string;
  date: string; // ISO
  courseId: string | null;
  sectionId: string | null;
  studentId: string;
  status: string;
  present: boolean;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  year: number;
}

export interface ActivityRecord {
  id: string;
  taskType: string;
  title: string;
  subjectId: string | null;
  subjectName: string | null;
  courseId: string | null;
  sectionId: string | null;
  createdAt: string;
  startAt: string | null;
  openAt: string | null;
  dueDate: string | null;
  status: string;
  assignedById: string | null;
  assignedByName: string | null;
  year: number;
}

/**
 * Servicio de base de datos Firestore
 * Reemplaza a SQLDatabaseService manteniendo la misma API
 */
export class FirestoreDatabaseService {
  private static _instance: FirestoreDatabaseService | null = null;

  static instance() {
    if (!this._instance) this._instance = new FirestoreDatabaseService();
    return this._instance;
  }

  private getDb() {
    const db = getFirestoreInstance();
    if (!db) {
      console.error('❌ Firestore no está inicializado. Verifica:');
      console.error('  1. NEXT_PUBLIC_USE_FIREBASE=true en .env.local');
      console.error('  2. Credenciales de Firebase configuradas');
      console.error('  3. Reiniciar el servidor de desarrollo');
      throw new Error('Firestore no está inicializado');
    }
    return db;
  }

  /**
   * Test de conexión a Firestore
   */
  async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      if (!isFirebaseEnabled()) {
        return { success: false, error: 'Firestore no está habilitado' };
      }

      const db = this.getDb();
      // 1) Intentar una operación de SOLO LECTURA sobre una colección que
      //    típicamente tiene permisos de lectura más permisivos en reglas.
      try {
        await getDocs(collection(db, 'courses'));
        return { success: true };
      } catch (readErr) {
        // 2) Fallback: intentar antiguo _health_check (requiere write). Mantener
        //    por compatibilidad si las reglas lo permiten explícitamente.
        try {
          const testRef = doc(db, '_health_check', 'test');
          await setDoc(testRef, { timestamp: Timestamp.now() }, { merge: true });
          await getDoc(testRef);
          return { success: true };
        } catch (writeErr: any) {
          const msg = writeErr?.message || (readErr as any)?.message || 'Unknown error';
          return { success: false, error: `Firestore permission error: ${msg}` };
        }
      }
    } catch (error: any) {
      console.error('Error en testConnection:', error);
      return { 
        success: false, 
        error: `Firestore error: ${error.message || String(error)}` 
      };
    }
  }

  // ==================== GRADES ====================

  /**
   * Guarda múltiples calificaciones (batch con límite de 100 por lote)
   */
  async saveGrades(grades: GradeRecord[]): Promise<{ success: boolean; error?: string }> {
    try {
      const db = this.getDb();
      const BATCH_SIZE = 20; // 🔥 REDUCIDO a 20 para evitar "resource-exhausted"
      let processed = 0;

      // 🆕 Paso 1: Asegurar que todos los cursos existen en Firebase
      const uniqueCourseIds = new Set<string>();
      grades.forEach(grade => {
        if (grade.courseId) {
          uniqueCourseIds.add(grade.courseId);
        }
      });

      console.log(`📚 Asegurando ${uniqueCourseIds.size} cursos en Firebase...`);
      for (const courseId of uniqueCourseIds) {
        try {
          const courseRef = doc(db, 'courses', courseId);
          const courseDoc = await getDoc(courseRef);
          
          if (!courseDoc.exists()) {
            // Crear el curso en Firebase si no existe
            await setDoc(courseRef, {
              id: courseId,
              name: courseId, // Placeholder - se actualizará con datos reales si están disponibles
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now()
            });
            console.log(`✅ Curso creado en Firebase: ${courseId}`);
          }
        } catch (courseError) {
          console.warn(`⚠️ No se pudo crear curso ${courseId}:`, courseError);
        }
      }

      // Paso 2: Guardar calificaciones en lotes MUY pequeños con pausas largas
      for (let i = 0; i < grades.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = grades.slice(i, i + BATCH_SIZE);

        for (const grade of chunk) {
          const courseId = grade.courseId || 'sin_curso';
          const gradeRef = doc(db, `courses/${courseId}/grades`, grade.id);
          
          const firestoreGrade = this.toFirestoreGrade(grade);
          batch.set(gradeRef, firestoreGrade, { merge: true });
        }

        await batch.commit();
        processed += chunk.length;
        
        // 🔇 Log cada 100 registros para no saturar consola
        if (processed % 100 === 0 || processed === grades.length) {
          console.log(`✅ Guardadas ${processed}/${grades.length} calificaciones`);
        }
        
        // ⏱️ Pausa de 600ms entre lotes para evitar "resource-exhausted"
        if (i + BATCH_SIZE < grades.length) {
          await new Promise(resolve => setTimeout(resolve, 600));
        }
      }

      return { success: true };
    } catch (error: any) {
      console.error('Error guardando calificaciones:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Obtiene calificaciones por año
   */
  async getGradesByYear(year: number): Promise<GradeRecord[]> {
    try {
      const db = this.getDb();
      const allGrades: GradeRecord[] = [];

      console.log(`🔍 [Firebase] Consultando calificaciones para año ${year}...`);

      // Camino rápido: consulta global por subcolección "grades" usando collectionGroup
      try {
        // Algunos documentos pueden tener year como número y otros como string.
        // Ejecutamos AMBAS consultas y combinamos resultados para evitar subcuentas.
        const results: any[] = [];
        try {
          console.log(`🔍 [Firebase] Intentando consulta con year como número: ${year}`);
          const snapNum = await getDocs(query(collectionGroup(db, 'grades'), where('year', '==', year)));
          console.log(`📊 [Firebase] Consulta con número retornó ${snapNum.size} documentos`);
          snapNum.forEach(d => results.push(d.data()));
        } catch (e: any) {
          console.warn(`⚠️ [Firebase] Error en consulta con year como número:`, e?.message);
        }
        try {
          console.log(`🔍 [Firebase] Intentando consulta con year como string: "${year}"`);
          const snapStr = await getDocs(query(collectionGroup(db, 'grades'), where('year', '==', String(year))));
          console.log(`📊 [Firebase] Consulta con string retornó ${snapStr.size} documentos`);
          snapStr.forEach(d => results.push(d.data()));
        } catch (e: any) {
          console.warn(`⚠️ [Firebase] Error en consulta con year como string:`, e?.message);
        }

        // Si obtuvimos resultados por collectionGroup, retornamos inmediatamente
        if (results.length > 0) {
          // De-duplicar por id si existiera
          const byId = new Map<string, any>();
          for (const r of results) {
            const id = String((r as any).id || `${(r as any).studentId}-${(r as any).testId}-${(r as any).gradedAt || ''}`);
            if (!byId.has(id)) byId.set(id, r);
          }
          const normalized = Array.from(byId.values()).map((g: any) => this.fromFirestoreGrade(g));
          normalized.sort((a, b) => new Date(b.gradedAt).getTime() - new Date(a.gradedAt).getTime());
          console.log(`✅ [Firebase] (CG) Total combinado: ${normalized.length} calificaciones para año ${year}`);
          
          // Log de muestra de datos
          if (normalized.length > 0) {
            console.log(`📋 [Firebase] Muestra de calificaciones (primeras 3):`, normalized.slice(0, 3).map(g => ({
              studentName: g.studentName,
              score: g.score,
              courseId: g.courseId,
              sectionId: g.sectionId,
              subjectId: g.subjectId,
              year: g.year
            })));
          }
          
          return normalized as GradeRecord[];
        } else {
          console.warn(`⚠️ [Firebase] CollectionGroup no retornó resultados, intentando fallback...`);
        }
      } catch (cgErr: any) {
        console.error(`❌ [Firebase] Error en collectionGroup query:`, cgErr?.message);
      }

      // Fallback: recorrer cursos y traer TODAS las calificaciones para inspección
      const coursesSnapshot = await getDocs(collection(db, 'courses'));
      console.log(`📚 [Firebase] Encontrados ${coursesSnapshot.size} cursos en Firebase`);
      
      const allGradesRaw: any[] = []; // Para inspeccionar estructura
      
      for (const courseDoc of coursesSnapshot.docs) {
        const courseId = courseDoc.id;
        const gradesRef = collection(db, `courses/${courseId}/grades`);
        
        // Traer TODAS las calificaciones sin filtro para inspección
        const allGradesInCourse = await getDocs(gradesRef);
        console.log(`  📂 [Firebase] Curso ${courseId}: ${allGradesInCourse.size} calificaciones`);
        
        allGradesInCourse.forEach(d => {
          const data = d.data();
          // 🔥 IMPORTANTE: Asegurar que courseId está en los datos
          if (!data.courseId) {
            data.courseId = courseId;
          }
          allGradesRaw.push(data);
          
          // Filtrar por año (con múltiples intentos)
          const dataYear = data.year;
          const matchesYear = 
            Number(dataYear) === year || 
            String(dataYear) === String(year) ||
            dataYear === year;
          
          if (matchesYear) {
            allGrades.push(this.fromFirestoreGrade(data));
          }
        });
      }
      
      // Log de diagnóstico de años encontrados
      if (allGradesRaw.length > 0) {
        const yearsFound = new Set(allGradesRaw.map(g => g.year));
        console.log(`🔍 [Firebase] Años encontrados en calificaciones:`, Array.from(yearsFound));
        console.log(`🔍 [Firebase] Muestra de 3 calificaciones RAW:`, allGradesRaw.slice(0, 3).map(g => ({
          year: g.year,
          typeofYear: typeof g.year,
          studentId: g.studentId,
          studentName: g.studentName,
          courseId: g.courseId,
          sectionId: g.sectionId,
          subjectId: g.subjectId,
          score: g.score
        })));
      }
      
      allGrades.sort((a, b) => new Date(b.gradedAt).getTime() - new Date(a.gradedAt).getTime());
      console.log(`✅ [Firebase] (Fallback) Total encontrado: ${allGrades.length} calificaciones para año ${year} (de ${allGradesRaw.length} totales)`);
      
      if (allGrades.length > 0) {
        console.log(`📋 [Firebase] Muestra de calificaciones filtradas (primeras 3):`, allGrades.slice(0, 3).map(g => ({
          studentName: g.studentName,
          score: g.score,
          courseId: g.courseId,
          sectionId: g.sectionId,
          subjectId: g.subjectId,
          year: g.year
        })));
      }
      
      return allGrades;
    } catch (error: any) {
      console.error('❌ [Firebase] Error obteniendo calificaciones:', error?.message || error);
      return [];
    }
  }

  /**
   * 🔥 NUEVA: Obtiene calificaciones filtradas por curso y sección (OPTIMIZADO)
   * Esta consulta reduce drásticamente la cantidad de datos transferidos
   * NOTA: Como sectionId no está en los documentos, filtramos solo por year y subjectId en Firebase,
   * y luego filtramos por sectionId en memoria
   */
  async getGradesByCourseAndSection(
    courseId: string,
    sectionId: string | null,
    year: number,
    subjectId?: string | null
  ): Promise<GradeRecord[]> {
    try {
      const db = this.getDb();
      console.log(`🔍 [Firebase] Consulta optimizada (collectionGroup)`, { courseId, sectionId, year, subjectId });

      // Helper interno para estandarizar salida desde snapshots
      const buildRecord = (d: any): GradeRecord => {
        const data = d.data();
        // Si el documento no incluye courseId, derivarlo desde el path: courses/{courseId}/grades/{id}
        if (!data.courseId) {
          try { data.courseId = d.ref?.parent?.parent?.id ?? data.courseId ?? null; } catch {}
        }
        return this.fromFirestoreGrade(data);
      };

      // 1) Intento principal (rápido): filtrar en Firebase por year + sectionId + subjectId y ordenar por gradedAt
      //    Esto puede requerir un índice compuesto; si falla, activaremos un fallback sin índices.
      try {
        const constraints: QueryConstraint[] = [where('year', '==', year)];
        const letter = sectionId && sectionId.length <= 2 ? String(sectionId).toLowerCase() : null;
        if (letter) constraints.push(where('sectionId', '==', letter));
        if (subjectId) constraints.push(where('subjectId', '==', subjectId));
        constraints.push(orderBy('gradedAt', 'desc'));

        const q = query(collectionGroup(db, 'grades'), ...constraints);
        const snap = await getDocs(q);
        const out: GradeRecord[] = snap.docs.map(buildRecord);

        // Si no hubo resultados y la sección podría estar en mayúscula, reintentar sólo cambiando la letra
        if (letter && out.length === 0) {
          const qUpper = query(
            collectionGroup(db, 'grades'),
            where('year', '==', year),
            where('sectionId', '==', letter.toUpperCase()),
            ...(subjectId ? [where('subjectId', '==', subjectId)] : []),
            orderBy('gradedAt', 'desc')
          );
          const snapUpper = await getDocs(qUpper);
          snapUpper.forEach((d: any) => out.push(buildRecord(d)));
        }

        console.log(`✅ [Firebase] (CG) Retornadas ${out.length} calificaciones (consulta indexada si disponible)`);
        return out;
      } catch (idxErr: any) {
        const msg = idxErr?.message || '';
        const needsIndex = /requires an index/i.test(msg) || idxErr?.code === 'failed-precondition';
        if (!needsIndex) throw idxErr; // Error real distinto a índice -> escalar al catch externo
        console.warn('⚠️ [Firebase] Consulta optimizada requiere índice. Activando fallback sin índice...', msg);
      }

      // 2) Fallback sin índices: consultar SOLO por year (y por year como string), sin orderBy, y filtrar en memoria
      const results: GradeRecord[] = [];
      try {
        const snapNum = await getDocs(query(collectionGroup(db, 'grades'), where('year', '==', year)));
        snapNum.forEach((d: any) => results.push(buildRecord(d)));
      } catch (e) {
        console.warn('⚠️ [Firebase] Falló consulta por year numérico en fallback.');
      }
      try {
        const snapStr = await getDocs(query(collectionGroup(db, 'grades'), where('year', '==', String(year))));
        snapStr.forEach((d: any) => results.push(buildRecord(d)));
      } catch (e) {
        console.warn('⚠️ [Firebase] Falló consulta por year string en fallback.');
      }

      // Filtrado en memoria por sectionId (acepta minúscula/mayúscula) y subjectId, si fueron provistos
      const letter = sectionId && sectionId.length <= 2 ? String(sectionId) : null;
      let normalized = results.filter(r => {
        const okSection = letter ? (r.sectionId === letter || r.sectionId === letter.toLowerCase() || r.sectionId === letter.toUpperCase()) : true;
        const okSubject = subjectId ? r.subjectId === subjectId : true;
        return okSection && okSubject;
      });

      // Si no obtuvimos nada y tenemos letra de sección, intentar fallback por sectionId únicamente (min y mayus)
      if (normalized.length === 0 && letter) {
        console.warn('⚠️ [Firebase] Fallback por year no arrojó resultados. Intentando por sectionId únicamente...');
        try {
          const s1 = await getDocs(query(collectionGroup(db, 'grades'), where('sectionId', '==', letter.toLowerCase())));
          s1.forEach((d: any) => results.push(buildRecord(d)));
        } catch {}
        try {
          const s2 = await getDocs(query(collectionGroup(db, 'grades'), where('sectionId', '==', letter.toUpperCase())));
          s2.forEach((d: any) => results.push(buildRecord(d)));
        } catch {}
        normalized = results.filter(r => {
          const okYear = Number(r.year) === Number(year) || String(r.year) === String(year);
          const okSection = r.sectionId === letter || r.sectionId === letter.toLowerCase() || r.sectionId === letter.toUpperCase();
          const okSubject = subjectId ? r.subjectId === subjectId : true;
          return okYear && okSection && okSubject;
        });
      }

      // Si aún así está vacío, intento C: muestreo limitado por gradedAt para filtrar en cliente
      if (normalized.length === 0) {
        console.warn('⚠️ [Firebase] Fallback por sectionId tampoco arrojó resultados. Intentando muestreo limitado por gradedAt...');
        try {
          const sampleSnap = await getDocs(query(collectionGroup(db, 'grades'), orderBy('gradedAt', 'desc'), limit(500)));
          const sample: GradeRecord[] = sampleSnap.docs.map(buildRecord);
          normalized = sample.filter(r => {
            const okYear = Number(r.year) === Number(year) || String(r.year) === String(year);
            const okSection = letter ? (r.sectionId === letter || r.sectionId === letter.toLowerCase() || r.sectionId === letter.toUpperCase()) : true;
            const okSubject = subjectId ? r.subjectId === subjectId : true;
            return okYear && okSection && okSubject;
          });
          console.log(`ℹ️ [Firebase] (Muestreo) Encontradas ${normalized.length} calificaciones tras muestreo`);
        } catch (e) {
          console.warn('⚠️ [Firebase] No se pudo realizar muestreo por gradedAt:', (e as any)?.message || e);
        }
      }

      // Intento D (garantizado): recorrer cursos y leer subcolección grades por curso (sin collectionGroup)
      if (normalized.length === 0) {
        console.warn('⚠️ [Firebase] Activando Fallback final: escaneo por cursos/courses/*/grades (sin índices compuestos)');
        const final: GradeRecord[] = [];
        try {
          const coursesSnapshot = await getDocs(collection(db, 'courses'));
          console.log(`📚 [Firebase] (Fallback final) ${coursesSnapshot.size} cursos`);
          for (const courseDoc of coursesSnapshot.docs) {
            const courseKey = courseDoc.id;
            try {
              const gradesRef = collection(db, `courses/${courseKey}/grades`);
              const snap = await getDocs(gradesRef); // sin filtros para evitar índices
              snap.forEach((d: any) => {
                const data = d.data();
                if (!data.courseId) data.courseId = courseKey; // rellenar
                const rec = this.fromFirestoreGrade(data);
                // filtros en memoria
                const okYear = Number(rec.year) === Number(year) || String(rec.year) === String(year);
                if (!okYear) return;
                const okSection = letter ? (rec.sectionId === letter || rec.sectionId === letter?.toLowerCase() || rec.sectionId === letter?.toUpperCase()) : true;
                if (!okSection) return;
                const okSubject = subjectId ? rec.subjectId === subjectId : true;
                if (!okSubject) return;
                final.push(rec);
              });
            } catch (perCourseErr) {
              // Silenciar por permisos o colecciones inexistentes
            }
          }
        } catch (scanErr) {
          console.warn('⚠️ [Firebase] Fallback final por cursos falló:', (scanErr as any)?.message || scanErr);
        }
        final.sort((a, b) => new Date(b.gradedAt).getTime() - new Date(a.gradedAt).getTime());
        console.log(`✅ [Firebase] (Fallback por cursos) Retornadas ${final.length} calificaciones`);
        return final;
      }

      // Ordenar en cliente por gradedAt desc
      normalized.sort((a, b) => new Date(b.gradedAt).getTime() - new Date(a.gradedAt).getTime());
      console.log(`✅ [Firebase] (Fallback sin índice) Retornadas ${normalized.length} calificaciones`);
      return normalized;
    } catch (error: any) {
      console.error('❌ [Firebase] Error en consulta optimizada:', error?.message || error);
      return [];
    }
  }

  /**
   * Obtiene calificaciones por estudiante
   */
  async getGradesByStudent(studentId: string, year?: number): Promise<GradeRecord[]> {
    try {
      const db = this.getDb();
      const allGrades: GradeRecord[] = [];

      const coursesSnapshot = await getDocs(collection(db, 'courses'));
      
      for (const courseDoc of coursesSnapshot.docs) {
        const courseId = courseDoc.id;
        const gradesRef = collection(db, `courses/${courseId}/grades`);
        const constraints: QueryConstraint[] = [where('studentId', '==', studentId)];
        
        if (year) constraints.push(where('year', '==', year));
        
        const q = query(gradesRef, ...constraints, orderBy('gradedAt', 'desc'));
        const gradesSnapshot = await getDocs(q);
        
        gradesSnapshot.forEach(doc => {
          const data = doc.data();
          // 🔥 IMPORTANTE: Asegurar que courseId está en los datos
          if (!data.courseId) {
            data.courseId = courseId;
          }
          allGrades.push(this.fromFirestoreGrade(data));
        });
      }

      return allGrades;
    } catch (error) {
      console.error('Error obteniendo calificaciones por estudiante:', error);
      return [];
    }
  }

  /**
   * Elimina todas las calificaciones de un año
   */
  async deleteGradesByYear(
    year: number,
    onProgress?: (deleted: number) => void
  ): Promise<{ success: boolean; deleted: number; error?: string }> {
    try {
      const db = this.getDb();
      let deleted = 0;

      const coursesSnapshot = await getDocs(collection(db, 'courses'));
      
      for (const courseDoc of coursesSnapshot.docs) {
        const gradesRef = collection(db, `courses/${courseDoc.id}/grades`);
        const q = query(gradesRef, where('year', '==', year));
        const gradesSnapshot = await getDocs(q);
        if (gradesSnapshot.size === 0) continue;

        // Eliminar en lotes más pequeños para evitar límites y actualizar progreso
        const docs = gradesSnapshot.docs;
        const CHUNK = 200;
        for (let i = 0; i < docs.length; i += CHUNK) {
          const part = docs.slice(i, i + CHUNK);
          const batch = writeBatch(db);
          for (const d of part) {
            batch.delete(d.ref);
          }
          await batch.commit();
          deleted += part.length;
          try { onProgress?.(deleted); } catch {}
        }
      }

      return { success: true, deleted };
    } catch (error: any) {
      console.error('Error eliminando calificaciones:', error);
      return { success: false, deleted: 0, error: error.message };
    }
  }

  // ==================== ATTENDANCE ====================

  /**
   * Guarda registros de asistencia (batch con límite de 100 por lote)
   */
  async saveAttendance(records: AttendanceRecord[]): Promise<{ success: boolean; error?: string }> {
    try {
      const db = this.getDb();
      const BATCH_SIZE = 50; // Reducido a 50 para evitar sobrecarga
      let processed = 0;

      // Dividir en lotes pequeños
      for (let i = 0; i < records.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = records.slice(i, i + BATCH_SIZE);

        for (const record of chunk) {
          const courseId = record.courseId || 'sin_curso';
          const attRef = doc(db, `courses/${courseId}/attendance`, record.id);
          
          const firestoreRecord = this.toFirestoreAttendance(record);
          batch.set(attRef, firestoreRecord, { merge: true });
        }

        await batch.commit();
        processed += chunk.length;
        console.log(`✅ Guardados ${processed}/${records.length} registros de asistencia`);
        
        // ⏱️ Pausa de 300ms entre lotes para evitar sobrecarga
        if (i + BATCH_SIZE < records.length) {
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }

      return { success: true };
    } catch (error: any) {
      console.error('Error guardando asistencia:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Obtiene asistencia por año
   */
  async getAttendanceByYear(year: number): Promise<AttendanceRecord[]> {
    try {
      const db = this.getDb();
      const allAttendance: AttendanceRecord[] = [];

      const coursesSnapshot = await getDocs(collection(db, 'courses'));
      
      for (const courseDoc of coursesSnapshot.docs) {
        try {
          const attRef = collection(db, `courses/${courseDoc.id}/attendance`);
          const q = query(attRef, where('year', '==', year));
          const attSnapshot = await getDocs(q);
          
          attSnapshot.forEach(doc => {
            allAttendance.push(this.fromFirestoreAttendance(doc.data()));
          });
        } catch (e) {
          // Silenciar errores de permisos por curso individual
        }
      }

      return allAttendance;
    } catch (error) {
      // Silenciar error general
      return [];
    }
  }

  /**
   * Elimina registros de asistencia por año
   */
  async deleteAttendanceByYear(year: number): Promise<{ success: boolean; deleted: number; error?: string }> {
    try {
      const db = this.getDb();
      let deleted = 0;

      const coursesSnapshot = await getDocs(collection(db, 'courses'));
      
      for (const courseDoc of coursesSnapshot.docs) {
        const attRef = collection(db, `courses/${courseDoc.id}/attendance`);
        const q = query(attRef, where('year', '==', year));
        const attSnapshot = await getDocs(q);
        
        const batch = writeBatch(db);
        attSnapshot.forEach(doc => {
          batch.delete(doc.ref);
          deleted++;
        });
        
        if (attSnapshot.size > 0) {
          await batch.commit();
        }
      }

      return { success: true, deleted };
    } catch (error: any) {
      console.error('Error eliminando asistencia:', error);
      return { success: false, deleted: 0, error: error.message };
    }
  }

  // ==================== ACTIVITIES ====================

  /**
   * Guarda actividades (batch con límite de 100 por lote)
   */
  async saveActivities(activities: ActivityRecord[]): Promise<{ success: boolean; error?: string }> {
    try {
      const db = this.getDb();
      const BATCH_SIZE = 20; // 🔥 REDUCIDO a 20 para evitar "resource-exhausted"
      let processed = 0;

      // Pre-chequeo de permisos específico para detectar temprano errores de reglas.
      // Esto evita procesar miles de actividades antes de descubrir un PERMISSION_DENIED genérico.
      try {
        const permRef = doc(db, '_perm_checks', 'activities_write');
        await setDoc(permRef, { ts: Timestamp.now(), scope: 'activities' }, { merge: true });
      } catch (permErr: any) {
        console.error('❌ Firestore: permiso de escritura denegado para actividades (pre-check).', permErr);
        return { success: false, error: `permission-precheck: ${permErr?.message || 'PERMISSION_DENIED'}` };
      }

      // 🆕 Paso 1: Asegurar que todos los cursos existen en Firebase
      const uniqueCourseIds = new Set<string>();
      activities.forEach(activity => {
        if (activity.courseId) {
          uniqueCourseIds.add(activity.courseId);
        }
      });

      console.log(`📚 Asegurando ${uniqueCourseIds.size} cursos en Firebase (actividades)...`);
      for (const courseId of uniqueCourseIds) {
        try {
          const courseRef = doc(db, 'courses', courseId);
          const courseDoc = await getDoc(courseRef);
          
          if (!courseDoc.exists()) {
            // Crear el curso en Firebase si no existe
            await setDoc(courseRef, {
              id: courseId,
              name: courseId, // Placeholder
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now()
            });
            console.log(`✅ Curso creado en Firebase: ${courseId}`);
          }
        } catch (courseError) {
          console.warn(`⚠️ No se pudo crear curso ${courseId}:`, courseError);
        }
      }

      // Paso 2: Guardar actividades en lotes MUY pequeños con pausas largas
      for (let i = 0; i < activities.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = activities.slice(i, i + BATCH_SIZE);

        for (const activity of chunk) {
          const courseId = activity.courseId || 'sin_curso';
          const actRef = doc(db, `courses/${courseId}/activities`, activity.id);
          
          const firestoreActivity = this.toFirestoreActivity(activity);
          batch.set(actRef, firestoreActivity, { merge: true });
        }

        await batch.commit();
        processed += chunk.length;
        
        // 🔇 Log cada 100 registros para no saturar consola
        if (processed % 100 === 0 || processed === activities.length) {
          console.log(`✅ Guardadas ${processed}/${activities.length} actividades`);
        }
        
        // ⏱️ Pausa de 600ms entre lotes para evitar "resource-exhausted"
        if (i + BATCH_SIZE < activities.length) {
          await new Promise(resolve => setTimeout(resolve, 600));
        }
      }

      return { success: true };
    } catch (error: any) {
      console.error('Error guardando actividades:', error);
      return { success: false, error: error.message };
    }
  }

  // ==================== CONVERSIONES ====================

  private toFirestoreGrade(grade: GradeRecord): DocumentData {
    return {
      ...grade,
      year: Number(grade.year), // Asegurar que year sea número
      gradedAt: Timestamp.fromDate(new Date(grade.gradedAt)),
      createdAt: Timestamp.fromDate(new Date(grade.createdAt)),
      updatedAt: Timestamp.fromDate(new Date(grade.updatedAt)),
    };
  }

  private fromFirestoreGrade(data: DocumentData): GradeRecord {
    return {
      ...data,
      gradedAt: data.gradedAt?.toDate?.()?.toISOString() || data.gradedAt,
      createdAt: data.createdAt?.toDate?.()?.toISOString() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.()?.toISOString() || data.updatedAt,
    } as GradeRecord;
  }

  private toFirestoreAttendance(record: AttendanceRecord): DocumentData {
    return {
      ...record,
      date: Timestamp.fromDate(new Date(record.date)),
      createdAt: Timestamp.fromDate(new Date(record.createdAt)),
      updatedAt: Timestamp.fromDate(new Date(record.updatedAt)),
    };
  }

  private fromFirestoreAttendance(data: DocumentData): AttendanceRecord {
    return {
      ...data,
      date: data.date?.toDate?.()?.toISOString() || data.date,
      createdAt: data.createdAt?.toDate?.()?.toISOString() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.()?.toISOString() || data.updatedAt,
    } as AttendanceRecord;
  }

  private toFirestoreActivity(activity: ActivityRecord): DocumentData {
    return {
      ...activity,
      createdAt: Timestamp.fromDate(new Date(activity.createdAt)),
      startAt: activity.startAt ? Timestamp.fromDate(new Date(activity.startAt)) : null,
      openAt: activity.openAt ? Timestamp.fromDate(new Date(activity.openAt)) : null,
      dueDate: activity.dueDate ? Timestamp.fromDate(new Date(activity.dueDate)) : null,
    };
  }

  private fromFirestoreActivity(data: DocumentData): ActivityRecord {
    const sanitize = (v: any) => typeof v === 'string' ? v.normalize('NFC').replace(/\s+/g, ' ').trim() : v;
    const isLikelyMojibake = (s: string) => /\b(ao|anos|organos|alimentacin|evaluacion|rganos|estacin|estaciones|cin)\b/i.test(s);
    const repairBasic = (s: string): string => {
      return s
  .replace(/\bano(s?)\b/gi, 'año$1')
  .replace(/\b(del|el|al|un|este|cada|por) ao\b/gi, (_, det) => `${det} año`)
  .replace(/\bao\b/gi, 'año')
        .replace(/\borganos\b/gi, 'órganos')
        .replace(/rganos/gi, 'órganos')
        .replace(/alimentacin/gi, 'alimentación')
        .replace(/evaluacion/gi, 'evaluación')
        .replace(/estacion(es?)/gi, 'estación$1')
        .replace(/cin(\b)/gi, 'ción$1');
    };
    const toISO = (value: any) => {
      if (value?.toDate) {
        try { return value.toDate().toISOString(); } catch { return null; }
      }
      return value ?? null;
    };

    const out = {
      ...data,
      createdAt: toISO(data.createdAt) || new Date().toISOString(),
      startAt: toISO(data.startAt),
      openAt: toISO(data.openAt),
      dueDate: toISO(data.dueDate),
    } as ActivityRecord;

    // Sanitización conservadora
    if (out.title) {
      out.title = sanitize(out.title);
      if (isLikelyMojibake(out.title)) out.title = repairBasic(out.title);
    }
    if ((out as any).subjectName) {
      (out as any).subjectName = sanitize((out as any).subjectName);
      if (isLikelyMojibake((out as any).subjectName)) (out as any).subjectName = repairBasic((out as any).subjectName);
    }

    return out;
  }

    /**
   * Obtiene estadísticas de uso
   * Nota: Esta función intenta contar documentos pero puede fallar por permisos.
   * Los errores se manejan silenciosamente y se devuelven ceros.
   */
  async getStats(): Promise<{
    grades: number;
    attendance: number;
    activities: number;
  }> {
    try {
      const db = this.getDb();
      let grades = 0, attendance = 0, activities = 0;

      // Intentar contar calificaciones desde la estructura de cursos
      try {
        const coursesSnapshot = await getDocs(collection(db, 'courses'));
        
        for (const courseDoc of coursesSnapshot.docs) {
          const courseId = courseDoc.id;
          try {
            const gradesSnap = await getDocs(collection(db, `courses/${courseId}/grades`));
            grades += gradesSnap.size;
          } catch (e) {
            // Silenciar errores de permisos en subcolecciones
          }
        }
      } catch (e) {
        // Silenciar errores de lectura de cursos
      }

      // Intentar contar asistencia desde la colección principal
      try {
        const attSnap = await getDocs(collection(db, 'attendance'));
        attendance = attSnap.size;
      } catch (e) {
        // Silenciar errores de permisos
      }

      // Intentar contar actividades desde la colección principal
      try {
        const actSnap = await getDocs(collection(db, 'activities'));
        activities = actSnap.size;
      } catch (e) {
        // Silenciar errores de permisos
      }

      return { grades, attendance, activities };
    } catch (error) {
      // Error general - devolver ceros sin loggear
      return { grades: 0, attendance: 0, activities: 0 };
    }
  }

  // ==================== MÉTODOS ADICIONALES PARA COMPATIBILIDAD ====================

  /**
   * Inserta calificaciones con callback de progreso
   */
  async insertGrades(grades: GradeRecord[], onProgress?: (progress: any) => void): Promise<{ success: boolean; error?: string }> {
    return this.saveGrades(grades);
  }

  /**
   * Cuenta calificaciones por año
   */
  async countGradesByYear(year: number): Promise<{ count: number; year: number }> {
    try {
      const grades = await this.getGradesByYear(year);
      return { count: grades.length, year };
    } catch (error) {
      console.error('Error counting grades by year:', error);
      return { count: 0, year };
    }
  }

  /**
   * Cuenta todas las calificaciones
   */
  async countAllGrades(): Promise<{ total: number }> {
    try {
      console.log('🔢 [Firebase] Contando todas las calificaciones...');
      const stats = await this.getStats();
      console.log(`✅ [Firebase] Total de calificaciones: ${stats.grades}`);
      return { total: stats.grades };
    } catch (error) {
      console.error('❌ [Firebase] Error counting all grades:', error);
      return { total: 0 };
    }
  }

  /**
   * Limpia todos los datos
   */
  async clearAllData(): Promise<{ success: boolean; error?: string }> {
    try {
      const db = this.getDb();
      console.log('🗑️ Iniciando limpieza completa del sistema...');
      const coursesSnapshot = await getDocs(collection(db, 'courses'));
      console.log(`📚 Encontrados ${coursesSnapshot.docs.length} cursos para limpiar`);

      // 1) Borrar subcolecciones de cada curso (grades, attendance, activities) y luego el documento del curso
      let processedCourses = 0;
      for (const courseDoc of coursesSnapshot.docs) {
        const courseId = courseDoc.id;

        // Utilidad: borrar todos los documentos de una subcolección en chunks
        const deleteSubcollection = async (path: string, collectionName: string) => {
          try {
            const coll = collection(db, path);
            const snap = await getDocs(coll);
            if (snap.size === 0) return 0;
            
            const CHUNK = 50; // 🔥 REDUCIDO de 200 a 50 para evitar resource-exhausted
            const docs = snap.docs;
            let deleted = 0;
            
            for (let i = 0; i < docs.length; i += CHUNK) {
              const part = docs.slice(i, i + CHUNK);
              const batch = writeBatch(db);
              for (const d of part) batch.delete(d.ref);
              await batch.commit();
              deleted += part.length;
              
              // ⏱️ Pausa de 400ms entre lotes para evitar "resource-exhausted"
              if (i + CHUNK < docs.length) {
                await new Promise(resolve => setTimeout(resolve, 400));
              }
            }
            
            console.log(`  ✅ ${collectionName}: ${deleted} registros eliminados`);
            return deleted;
          } catch (e) {
            console.warn(`[Firestore clearAllData] No se pudo limpiar subcolección ${path}:`, e);
            return 0;
          }
        };

        console.log(`\n🔄 Procesando curso: ${courseId}`);
        await deleteSubcollection(`courses/${courseId}/grades`, 'Calificaciones');
        await deleteSubcollection(`courses/${courseId}/attendance`, 'Asistencia');
        await deleteSubcollection(`courses/${courseId}/activities`, 'Actividades');

        // Finalmente eliminar el documento del curso
        try {
          await deleteDoc(doc(db, 'courses', courseId));
          processedCourses++;
          console.log(`✅ Curso eliminado: ${courseId} (${processedCourses}/${coursesSnapshot.docs.length})`);
        } catch (e) {
          console.warn(`[Firestore clearAllData] No se pudo eliminar el curso ${courseId}:`, e);
        }
        
        // ⏱️ Pausa de 800ms entre cursos para evitar sobrecarga
        if (processedCourses < coursesSnapshot.docs.length) {
          await new Promise(resolve => setTimeout(resolve, 800));
        }
      }

      // 2) Intentar limpiar colecciones de estructura y usuarios si existieran
      console.log('\n🗑️ Limpiando colecciones del sistema...');
      const maybeCollections = [
        'users',
        'students',
        'teachers',
        'administrators',
        'sections',
        'subjects',
        'teacher-assignments',
        'student-assignments',
        'assignments'
      ];

      for (const collName of maybeCollections) {
        try {
          const snap = await getDocs(collection(db, collName));
          if (snap.size === 0) {
            console.log(`  ⚪ ${collName}: vacía`);
            continue;
          }
          
          const CHUNK = 50; // 🔥 REDUCIDO de 300 a 50 para evitar resource-exhausted
          const docs = snap.docs;
          let deleted = 0;
          
          for (let i = 0; i < docs.length; i += CHUNK) {
            const part = docs.slice(i, i + CHUNK);
            const batch = writeBatch(db);
            for (const d of part) batch.delete(d.ref);
            await batch.commit();
            deleted += part.length;
            
            // ⏱️ Pausa de 400ms entre lotes
            if (i + CHUNK < docs.length) {
              await new Promise(resolve => setTimeout(resolve, 400));
            }
          }
          
          console.log(`  ✅ ${collName}: ${deleted} registros eliminados`);
          
          // ⏱️ Pausa de 500ms entre colecciones
          await new Promise(resolve => setTimeout(resolve, 500));
          
        } catch (e) {
          // Si la colección no existe o hay permisos restringidos, registrar y continuar
          console.info(`  ⚠️ ${collName}: no disponible o ya vacía`);
        }
      }

      console.log('\n✅ Limpieza completa del sistema finalizada');
      return { success: true };
    } catch (error: any) {
      console.error('❌ Error en limpieza del sistema:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Inserta registros de asistencia con callback de progreso
   */
  async insertAttendance(records: AttendanceRecord[], onProgress?: (progress: any) => void): Promise<{ success: boolean; error?: string }> {
    return this.saveAttendance(records);
  }

  /**
   * Cuenta registros de asistencia por año
   */
  async countAttendanceByYear(year: number): Promise<number> {
    const records = await this.getAttendanceByYear(year);
    return records.length;
  }

  /**
   * Cuenta todos los registros de asistencia
   */
  async countAllAttendance(): Promise<number> {
    const stats = await this.getStats();
    return stats.attendance;
  }

  /**
   * Inserta actividades con callback de progreso
   */
  async insertActivities(activities: ActivityRecord[], onProgress?: (progress: any) => void): Promise<{ success: boolean; error?: string }> {
    return this.saveActivities(activities);
  }

  /**
   * Obtiene actividades por año con filtros opcionales.
   * Filtros soportados: courseId (optimiza recorrido), sectionId, subjectId.
   * Compatibilidad: la firma anterior (solo año) sigue funcionando.
   */
  async getActivitiesByYear(year: number, filters?: { courseId?: string | null; sectionId?: string | null; subjectId?: string | null }): Promise<{ activities: ActivityRecord[] }> {
    try {
      const db = this.getDb();
      const allActivities: ActivityRecord[] = [];
      const sanitize = (v: any) => typeof v === 'string' ? v.normalize('NFC').replace(/\s+/g, ' ').trim() : v;
      const isLikelyMojibake = (s: string) => /\b(ao|anos|organos|alimentacin|evaluacion|rganos|estacin|estaciones|cin)\b/i.test(s);
      const repairBasic = (s: string): string => {
        // Reglas muy conservadoras para no sobrecorregir
        return s
          .replace(/\bano(s?)\b/gi, 'año$1')
          .replace(/\borganos\b/gi, 'órganos')
          .replace(/rganos/gi, 'órganos')
          .replace(/alimentacin/gi, 'alimentación')
          .replace(/evaluacion/gi, 'evaluación')
          .replace(/estacion(es?)/gi, 'estación$1')
          .replace(/cin(\b)/gi, 'ción$1');
      };

      const { courseId, sectionId, subjectId } = filters || {};

      // Si se especifica courseId, limitar a ese curso para reducir lecturas
      const courseDocs = [] as any[];
      if (courseId) {
        const specific = await getDoc(doc(db, 'courses', String(courseId)));
        if (specific.exists()) courseDocs.push(specific);
        else return { activities: [] }; // curso inexistente: retornar vacío
      } else {
        const coursesSnapshot = await getDocs(collection(db, 'courses'));
        courseDocs.push(...coursesSnapshot.docs);
      }

      for (const courseDoc of courseDocs) {
        const cId = courseDoc.id;
        const activitiesRef = collection(db, `courses/${cId}/activities`);
        const constraints: QueryConstraint[] = [where('year', '==', year)];
        if (sectionId) constraints.push(where('sectionId', '==', sectionId));
        if (subjectId) constraints.push(where('subjectId', '==', subjectId));
        const q = query(activitiesRef, ...constraints);
        const snap = await getDocs(q);
        snap.forEach(docSnap => {
          const raw = this.fromFirestoreActivity(docSnap.data());
          // Sanitización ligera y reparación mínima (solo si parece mojibake)
          raw.title = sanitize(raw.title);
          if (raw.subjectName) raw.subjectName = sanitize(raw.subjectName);
          if (raw.title && isLikelyMojibake(raw.title)) raw.title = repairBasic(raw.title);
          if (raw.subjectName && isLikelyMojibake(raw.subjectName)) raw.subjectName = repairBasic(raw.subjectName);
          allActivities.push(raw);
        });
      }

      return { activities: allActivities };
    } catch (error) {
      console.error('Error obteniendo actividades (con filtros opcionales):', error);
      return { activities: [] };
    }
  }

  async deleteActivitiesByYear(year: number, onProgress?: (deleted: number) => void): Promise<{ success: boolean; deleted: number; error?: string }> {
    try {
      const db = this.getDb();
      let deleted = 0;

      const coursesSnapshot = await getDocs(collection(db, 'courses'));

      for (const courseDoc of coursesSnapshot.docs) {
        const activitiesRef = collection(db, `courses/${courseDoc.id}/activities`);
        const activitiesSnapshot = await getDocs(query(activitiesRef, where('year', '==', year)));
        if (activitiesSnapshot.size === 0) continue;

        const docs = activitiesSnapshot.docs;
        const CHUNK = 200;
        for (let i = 0; i < docs.length; i += CHUNK) {
          const part = docs.slice(i, i + CHUNK);
          const batch = writeBatch(db);
          for (const d of part) {
            batch.delete(d.ref);
          }
          await batch.commit();
          deleted += part.length;
          try { onProgress?.(deleted); } catch {}
        }
      }

      return { success: true, deleted };
    } catch (error: any) {
      console.error('Error eliminando actividades:', error);
      return { success: false, deleted: 0, error: error.message };
    }
  }
}

// Instancia singleton
export const firestoreDB = FirestoreDatabaseService.instance();
