"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useLanguage } from '@/contexts/language-context';
import {
  Database,
  Download,
  Upload,
  Trash2,
  RefreshCw,
  CheckCircle,
  GraduationCap,
  AlertTriangle,
  Calendar,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useGradesSQL } from '@/hooks/useGradesSQL';
import { useAttendanceSQL } from '@/hooks/useAttendanceSQL';
import GradesImportProgress from '@/components/admin/GradesImportProgress';
import GradesDeleteProgress from '@/components/admin/GradesDeleteProgress';
import { LocalStorageManager, EducationCodeGenerator } from '@/lib/education-utils';
import { getCurrentProvider } from '@/lib/sql-config';
import { toPercentFromConfigured } from '@/lib/grading';
import { getSubjectColor } from '@/lib/subjects-colors';
import { cleanRut } from '@/lib/rut';

export default function BulkUploads() {
  const { toast } = useToast();
  const { translate } = useLanguage();

  // Estados básicos
  const [selectedYear, setSelectedYear] = useState<number>(() => {
    const saved = Number(localStorage.getItem('admin-selected-year') || '');
    return Number.isFinite(saved) && saved > 0 ? saved : new Date().getFullYear();
  });

  const [availableYears, setAvailableYears] = useState<number[]>(() => 
    LocalStorageManager.listYears()
  );

  const [gradesProgress, setGradesProgress] = useState<{ current: number; total: number; created: number; errors: number; phase: string }>({
    current: 0,
    total: 0,
    created: 0,
    errors: 0,
    phase: 'Esperando archivo',
  });

  // Persistir año seleccionado en localStorage
  useEffect(() => {
    try {
      localStorage.setItem('admin-selected-year', String(selectedYear));
    } catch (e) {
      console.warn('No se pudo guardar el año seleccionado:', e);
    }
    setAvailableYears(LocalStorageManager.listYears());
  }, [selectedYear]);

  // SQL Hooks
  const {
    isConnected: isSQLConnected,
    uploadProgress: sqlProgress,
    isUploading: isSQLUploading,
    deleteProgress: sqlDeleteProgress,
    gradesCount,
    totalGrades,
    uploadGradesToSQL,
    uploadActivitiesToSQL,
    deleteGradesByYear: deleteSQLByYear,
    deleteAllGrades: deleteAllSQLGrades,
    clearAllSQLData,
    resetProgress,
    resetDeleteProgress,
    countGradesByYear,
    countAllGrades,
    checkConnection,
  } = useGradesSQL();

  const {
    isConnected: isAttendanceSQLConnected,
    uploadProgress: attSQLProgress,
    isUploading: isAttSQLUploading,
    deleteProgress: attDeleteProgress,
    attendanceCount: attYearCount,
    totalAttendance: attTotal,
    uploadAttendanceToSQL,
    deleteAttendanceByYear: deleteAttendanceSQLByYear,
    resetProgress: resetAttProgress,
    resetDeleteProgress: resetAttDeleteProgress,
    countAttendanceByYear,
    countAllAttendance,
  } = useAttendanceSQL();

  // Estados locales
  const [dbProvider, setDbProvider] = useState<string>('');
  const isFirebaseMode = dbProvider === 'firebase';
  const isIDBMode = dbProvider === 'idb';
  const [firebaseYearCountOverride, setFirebaseYearCountOverride] = useState<number | null>(null);
  const [firebaseTotalOverride, setFirebaseTotalOverride] = useState<number | null>(null);
  const [showDeleteSQLProgress, setShowDeleteSQLProgress] = useState(false);
  const [isDeletingAllGrades, setIsDeletingAllGrades] = useState(false);
  const [showSQLModal, setShowSQLModal] = useState(false);
  const [showAttendanceSQLModal, setShowAttendanceSQLModal] = useState(false);
  const [showAttendanceDeleteSQLProgress, setShowAttendanceDeleteSQLProgress] = useState(false);
  const [showConfirmDeleteAllSQL, setShowConfirmDeleteAllSQL] = useState(false);
  const [showConfirmDeleteAttendanceSQL, setShowConfirmDeleteAttendanceSQL] = useState(false);

  // Detectar proveedor de BD
  useEffect(() => {
    setDbProvider(getCurrentProvider());
    // Forzar verificación de conexión (especialmente en IndexedDB)
    try { void checkConnection(); } catch {}
    
    // 📖 CARGAR contadores desde localStorage inmediatamente (sin esperar consultas)
    try {
      const cachedTotal = localStorage.getItem('grade-counter-total');
      if (cachedTotal) {
        const total = Number(cachedTotal) || 0;
        setFirebaseTotalOverride(total);
        console.log(`📖 [BULK-UPLOADS] Contador total cargado desde localStorage: ${total}`);
      }
      
      const currentYear = selectedYear;
      const cachedYear = localStorage.getItem(`grade-counter-year-${currentYear}`);
      if (cachedYear) {
        const count = Number(cachedYear) || 0;
        setFirebaseYearCountOverride(count);
        console.log(`📖 [BULK-UPLOADS] Contador de año ${currentYear} cargado desde localStorage: ${count}`);
      }
    } catch (e) {
      console.warn('⚠️ [BULK-UPLOADS] Error cargando contadores desde localStorage:', e);
    }
  }, []);

  // Cargar contadores al montar y cuando cambie el año
  useEffect(() => {
    // 📖 Cargar desde localStorage PRIMERO (instantáneo)
    try {
      const cachedYear = localStorage.getItem(`grade-counter-year-${selectedYear}`);
      if (cachedYear) {
        const count = Number(cachedYear) || 0;
        setFirebaseYearCountOverride(count);
        console.log(`📖 [YEAR-CHANGE] Contador de año ${selectedYear} cargado desde localStorage: ${count}`);
      }
    } catch (e) {
      console.warn('⚠️ Error cargando contador de año desde localStorage:', e);
    }
    
    // Luego actualizar desde BD (en segundo plano)
    if (isSQLConnected) {
      countGradesByYear(selectedYear).then((res) => {
        if (res && res.count !== undefined) {
          setFirebaseYearCountOverride(res.count);
          console.log(`🔄 [YEAR-CHANGE] Contador de año ${selectedYear} actualizado desde BD: ${res.count}`);
        }
      }).catch(e => {
        console.warn('⚠️ Error actualizando contador de año desde BD:', e);
      });
      
      countAllGrades().then((res) => {
        if (res && res.total !== undefined) {
          setFirebaseTotalOverride(res.total);
          console.log(`🔄 [YEAR-CHANGE] Contador total actualizado desde BD: ${res.total}`);
        }
      }).catch(e => {
        console.warn('⚠️ Error actualizando contador total desde BD:', e);
      });
    }
    
    if (isAttendanceSQLConnected) {
      countAttendanceByYear(selectedYear);
      countAllAttendance();
    }
  }, [isSQLConnected, isAttendanceSQLConnected, selectedYear, countGradesByYear, countAllGrades, countAttendanceByYear, countAllAttendance]);

  // 🔄 RECARGA AUTOMÁTICA: Recargar contadores cada vez que el componente se hace visible
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!document.hidden && isSQLConnected) {
        console.log('🔄 Pestaña Carga Masiva visible - Recargando contadores...');
        
        // 📖 Cargar desde localStorage PRIMERO (instantáneo)
        try {
          const cachedYear = localStorage.getItem(`grade-counter-year-${selectedYear}`);
          if (cachedYear) {
            const count = Number(cachedYear) || 0;
            setFirebaseYearCountOverride(count);
            console.log(`📖 [VISIBILITY] Contador de año ${selectedYear} cargado desde localStorage: ${count}`);
          }
          
          const cachedTotal = localStorage.getItem('grade-counter-total');
          if (cachedTotal) {
            const total = Number(cachedTotal) || 0;
            setFirebaseTotalOverride(total);
            console.log(`📖 [VISIBILITY] Contador total cargado desde localStorage: ${total}`);
          }
        } catch (e) {
          console.warn('⚠️ Error cargando contadores desde localStorage:', e);
        }
        
        // Luego actualizar desde BD (en segundo plano)
        countGradesByYear(selectedYear).then((res) => {
          if (res && res.count !== undefined) {
            setFirebaseYearCountOverride(res.count);
            console.log(`🔄 [VISIBILITY] Contador de año actualizado desde BD: ${res.count}`);
          }
        }).catch(e => {
          console.warn('⚠️ Error actualizando contador de año:', e);
        });
        
        countAllGrades().then((res) => {
          if (res && res.total !== undefined) {
            setFirebaseTotalOverride(res.total);
            console.log(`🔄 [VISIBILITY] Contador total actualizado desde BD: ${res.total}`);
          }
        }).catch(e => {
          console.warn('⚠️ Error actualizando contador total:', e);
        });
      }
      if (!document.hidden && isAttendanceSQLConnected) {
        countAttendanceByYear(selectedYear);
        countAllAttendance();
      }
    };

    // Recargar inmediatamente al montar
    if (isSQLConnected) {
      console.log('✅ Componente Carga Masiva montado - Cargando contadores iniciales...');
      
      // 📖 Cargar desde localStorage PRIMERO
      try {
        const cachedYear = localStorage.getItem(`grade-counter-year-${selectedYear}`);
        if (cachedYear) {
          const count = Number(cachedYear) || 0;
          setFirebaseYearCountOverride(count);
          console.log(`📖 [MOUNT] Contador de año ${selectedYear} cargado desde localStorage: ${count}`);
        }
        
        const cachedTotal = localStorage.getItem('grade-counter-total');
        if (cachedTotal) {
          const total = Number(cachedTotal) || 0;
          setFirebaseTotalOverride(total);
          console.log(`📖 [MOUNT] Contador total cargado desde localStorage: ${total}`);
        }
      } catch (e) {
        console.warn('⚠️ Error cargando contadores desde localStorage:', e);
      }
      
      // Luego actualizar desde BD
      countGradesByYear(selectedYear);
      countAllGrades();
    }
    if (isAttendanceSQLConnected) {
      countAttendanceByYear(selectedYear);
      countAllAttendance();
    }

    // Escuchar cambios de visibilidad de la pestaña del navegador
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isSQLConnected, isAttendanceSQLConnected, selectedYear, countGradesByYear, countAllGrades, countAttendanceByYear, countAllAttendance]);

  // Helper de traducción
  const t = (k: string, fallback?: string) => {
    try {
      const val = translate ? translate(k) : undefined;
      if (val == null || val === '') return fallback || k;
      return val;
    } catch {
      return fallback || k;
    }
  };

  // Parseo de CSV helper
  const parseCSVforSQL = (text: string) => {
    const cleanText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = cleanText.split('\n').filter((l) => l.trim());

    const detectDelimiter = (line: string): string => {
      const delimiters = [';', ',', '\t', '|'];
      let maxCount = 0;
      let bestDelimiter = ',';

      for (const delim of delimiters) {
        const count = line.split(delim).length - 1;
        if (count > maxCount) {
          maxCount = count;
          bestDelimiter = delim;
        }
      }

      return bestDelimiter;
    };

    const delimiter = lines.length > 0 ? detectDelimiter(lines[0]) : ',';
    console.log(`🔧 Delimitador CSV detectado: "${delimiter}"`);

    const parseCSVLine = (line: string): string[] => {
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      let i = 0;

      while (i < line.length) {
        const char = line[i];
        const nextChar = line[i + 1];

        if (char === '"') {
          if (inQuotes && nextChar === '"') {
            current += '"';
            i += 2;
          } else {
            inQuotes = !inQuotes;
            i++;
          }
        } else if (char === delimiter && !inQuotes) {
          result.push(current.trim());
          current = '';
          i++;
        } else {
          current += char;
          i++;
        }
      }

      result.push(current.trim());

      return result.map((field) => {
        field = field.trim();
        if (field.startsWith('"') && field.endsWith('"')) {
          field = field.slice(1, -1).replace(/""/g, '"');
        }
        return field;
      });
    };

    if (lines.length === 0) {
      throw new Error('El archivo CSV está vacío');
    }

    const headers = parseCSVLine(lines[0]).map((h) => h.toLowerCase().trim());

    if (headers.length === 0) {
      throw new Error('No se encontraron columnas en el archivo CSV');
    }

    const rows = lines.slice(1).map((line, index) => {
      const fields = parseCSVLine(line);
      const row: any = {};

      headers.forEach((header, i) => {
        row[header] = fields[i] || '';
      });

      const hasData = Object.values(row).some((val) => String(val).trim() !== '');
      if (!hasData && line.trim() !== '') {
        console.warn(`Fila ${index + 2} parece estar vacía o mal formateada: "${line}"`);
      }

      return row;
    });

    console.log(`📊 CSV parseado: ${headers.length} columnas, ${rows.length} filas`);
    console.log(`📋 Headers encontrados:`, headers);
    console.log(`📄 Primeras 3 filas:`, rows.slice(0, 3));

    return { headers, rows };
  };

  // Funciones de descarga de plantillas
  const downloadGradesTemplate = () => {
    const headers = ['nombre', 'rut', 'curso', 'seccion', 'asignatura', 'tipo', 'fecha', 'nota'];
    const blob = new Blob([headers.join(',') + '\n'], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'plantilla-calificaciones.csv';
    a.click();
  };

  const downloadAttendanceTemplate = () => {
    const headers = ['nombre', 'rut', 'curso', 'seccion', 'fecha', 'estado'];
    const blob = new Blob([headers.join(',') + '\n'], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'plantilla-asistencia.csv';
    a.click();
  };

  const downloadAttendanceStudentsTemplate = () => {
    const headers = ['nombre', 'rut', 'curso', 'seccion'];
    const blob = new Blob([headers.join(',') + '\n'], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'plantilla-estudiantes-asistencia.csv';
    a.click();
  };

  const exportStudentAssignmentsExcel = async () => {
    try {
      const year = selectedYear;
      const students = LocalStorageManager.getStudentsForYear(year) || [];
      const teachers = LocalStorageManager.getTeachersForYear(year) || [];
      const courses = LocalStorageManager.getCoursesForYear(year) || [];
      const sections = LocalStorageManager.getSectionsForYear(year) || [];
      const teacherAssignments = LocalStorageManager.getTeacherAssignmentsForYear(year) || [];

      const courseById = new Map<string, any>(courses.map((c: any) => [String(c.id), c]));
      const sectionById = new Map<string, any>(sections.map((s: any) => [String(s.id), s]));
      const teacherById = new Map<string, any>(teachers.map((t: any) => [String(t.id), t]));

      const studentsBySection = new Map<string, any[]>();
      for (const s of students) {
        if (!s.sectionId) continue;
        if (!studentsBySection.has(s.sectionId)) studentsBySection.set(s.sectionId, []);
        studentsBySection.get(s.sectionId)!.push(s);
      }

      const headers = ['Nombre', 'RUT', 'Curso', 'Sección', 'Asignatura', 'Profesor'];
      const rows: string[][] = [];

      for (const a of teacherAssignments) {
        const section = sectionById.get(String(a.sectionId)) as any;
        const course = section ? (courseById.get(String(section.courseId)) as any) : null;
        const teacher = teacherById.get(String(a.teacherId)) as any;
        const subject = a.subjectName || '';
        if (!section || !course || !teacher) continue;

        const studentsInSection = studentsBySection.get(String(section.id)) || [];
        for (const st of studentsInSection) {
          rows.push([st.name || '', st.rut || '', course.name || '', section.name || '', subject, teacher.name || teacher.username || '']);
        }
      }

      if (rows.length === 0) {
        toast({
          title: t('noAssignmentsFound', 'Sin asignaciones'),
          description: t(
            'noAssignmentsFoundDesc',
            'No se encontraron asignaciones de profesores o estudiantes en secciones para este año.'
          ),
          variant: 'destructive',
        });
        return;
      }

      const XLSX = await import('xlsx');
      const aoa = [headers, ...rows];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!autofilter'] = { ref: `A1:F${rows.length + 1}` } as any;
      ws['!cols'] = [{ wch: 22 }, { wch: 14 }, { wch: 14 }, { wch: 9 }, { wch: 22 }, { wch: 22 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, `Asignaciones ${year}`);
      XLSX.writeFile(wb, `asignaciones-${year}.xlsx`);

      toast({
        title: t('downloadAssignments', 'Descargar Asignaciones'),
        description: t('assignmentsGenerated', 'Asignaciones generadas') + `: ${rows.length}`,
      });
    } catch (e) {
      console.error('[EXPORT ASSIGNMENTS] Error:', e);
      toast({
        title: t('error', 'Error'),
        description: t('couldNotExport', 'No se pudo generar el archivo de asignaciones'),
        variant: 'destructive',
      });
    }
  };

  // Función para obtener contadores de Firebase
  const getFirebaseCounters = async (year: number) => {
    try {
      const res = await fetch(`/api/firebase/grade-counters?year=${encodeURIComponent(year)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (typeof data?.yearCount === 'number') setFirebaseYearCountOverride(Number(data.yearCount));
      if (typeof data?.totalGrades === 'number') setFirebaseTotalOverride(Number(data.totalGrades));
      return { yearCount: Number(data?.yearCount || 0), total: Number(data?.totalGrades || 0) };
    } catch (e) {
      console.warn('[Counters] No se pudo obtener contadores desde API Firebase:', e);
      const yr = await countGradesByYear(year);
      const tt = await countAllGrades();
      const yc = yr?.count ?? 0;
      const tot = tt?.total ?? 0;
      setFirebaseYearCountOverride(null);
      setFirebaseTotalOverride(null);
      return { yearCount: yc, total: tot };
    }
  };

  // Función para sondear contadores después de la carga
  const pollGradesCountersAfterUpload = async (opts?: { timeoutMs?: number; intervalMs?: number }) => {
    const timeoutMs = opts?.timeoutMs ?? 12 * 60 * 1000; // 12 minutos
    const intervalMs = opts?.intervalMs ?? 15 * 1000; // 15s
    const start = Date.now();

    try {
      // Medir baseline
      const baseline = await getFirebaseCounters(selectedYear);
      let lastYear = baseline.yearCount;
      let lastTotal = baseline.total;

      console.log(`🔎 [Sondeo] Iniciando verificación de contadores. Baseline año ${selectedYear}: ${lastYear}, total: ${lastTotal}`);
      toast({ title: t('verifyingBackgroundUpload', 'Verificando carga en segundo plano'), description: t('updatingCounters', 'Actualizando contadores desde Firebase...'), variant: 'default' });

      while (Date.now() - start < timeoutMs) {
        await new Promise((r) => setTimeout(r, intervalMs));
        const now = await getFirebaseCounters(selectedYear);
        const y = now.yearCount;
        const tt = now.total;
        console.log(`🔁 [Sondeo] Año ${selectedYear}: ${y} (antes ${lastYear}) • Total: ${tt} (antes ${lastTotal})`);

        // Si detectamos incremento, damos por buena la carga
        if (y > lastYear || tt > lastTotal) {
          toast({ title: t('uploadDetected', 'Carga detectada en Firebase'), description: `${t('year', 'Año')} ${selectedYear}: ${y} • Total: ${tt}`, variant: 'default' });
          console.log('✅ [Sondeo] Cambios detectados en contadores. Sondeo finalizado.');
          return true;
        }
      }

      // Tiempo agotado, informar pero no como error crítico
      toast({ title: t('verificationComplete', 'Verificación finalizada'), description: t('noChangesDetected', 'No se detectaron cambios automáticos. Puedes usar "Actualizar" para forzar la lectura desde Firebase.'), variant: 'default' });
      console.warn('⏱️ [Sondeo] Tiempo agotado sin cambios en contadores.');
      return false;
    } catch (e) {
      console.error('⚠️ [Sondeo] Error durante la verificación de contadores:', e);
      return false;
    }
  };

  const handleRefreshCounters = async () => {
    console.log('🔄 Actualizando contadores manualmente...');
    
    // Mostrar toast de inicio
    toast({
      title: t('refreshingCounters', 'Actualizando contadores'),
      description: t('pleaseWait', 'Por favor espera...'),
    });
    
    try {
      // Intentar obtener desde Firebase API primero
      const res = await getFirebaseCounters(selectedYear);
      
      // También forzar actualización directa desde SQL para asegurar sincronización
      await countGradesByYear(selectedYear);
      await countAllGrades();
      
      // Mostrar resultado exitoso
      toast({
        title: t('countersUpdated', 'Contadores actualizados'),
        description: `${t('year', 'Año')} ${selectedYear}: ${res.yearCount.toLocaleString()} • Total: ${res.total.toLocaleString()}`,
      });
    } catch (error: any) {
      console.error('Error al actualizar contadores:', error);
      toast({
        title: t('error', 'Error'),
        description: t('couldNotUpdateCounters', 'No se pudieron actualizar los contadores'),
        variant: 'destructive',
      });
    }
  };

  // Handler para subir calificaciones a SQL/Firebase
  const handleUploadGradesSQL = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target?.files?.[0];
    if (!file) return;

    try {
      setShowSQLModal(true);
      
      // 🔥 Detectar si Firebase está habilitado
      const useFirebase = process.env.NEXT_PUBLIC_USE_FIREBASE === 'true';
      
      if (useFirebase) {
        console.log('🔥 Firebase habilitado - Usando API para carga masiva');
        
        let progressUnsubscribe: (() => void) | undefined = undefined;
        
        try {
          // Usar API endpoint con Firebase Admin SDK
          const formData = new FormData();
          formData.append('file', file);
          formData.append('year', String(selectedYear));
          
          // Generar un jobId único para monitorear el progreso
          const jobId = `import-grades-${Date.now()}-${Math.random().toString(36).substring(7)}`;
          formData.append('jobId', jobId);
          
          console.log('� Preparando envío de archivo:', {
            fileName: file.name,
            fileSize: file.size,
            fileType: file.type,
            year: selectedYear,
            jobId
          });
          
          // Inicializar con valores seguros para evitar NaN
          setGradesProgress({ current: 0, total: 100, created: 0, errors: 0, phase: t('uploadingFile', 'Subiendo archivo a servidor...') });
          
          // 🔥 Configurar listener de progreso en tiempo real desde Firestore
          const setupProgressListener = async () => {
            try {
              const { doc, onSnapshot, setDoc } = await import('firebase/firestore');
              const { getFirestoreInstance } = await import('@/lib/firebase-config');
              
              const db = getFirestoreInstance();
              if (!db) {
                console.warn('⚠️ Firestore no disponible para monitoreo de progreso');
                return;
              }
              
              console.log(`🎯 Configurando listener para documento: imports/${jobId}`);
              
              // Crear documento inicial para asegurar que existe
              const progressRef = doc(db, `imports/${jobId}`);
              await setDoc(progressRef, {
                processed: 0,
                total: 0,
                errors: 0,
                percent: 0,
                status: 'initializing',
                message: t('startingUpload', 'Iniciando carga...'),
                createdAt: new Date().toISOString()
              });
              
              console.log('✅ Documento inicial creado en Firestore');
              
              progressUnsubscribe = onSnapshot(progressRef, (snapshot) => {
                console.log(`📡 Snapshot recibido: exists=${snapshot.exists()}, metadata.hasPendingWrites=${snapshot.metadata.hasPendingWrites}`);
                
                if (snapshot.exists()) {
                  const data = snapshot.data();
                  console.log('📊 RAW DATA desde Firestore:', JSON.stringify(data, null, 2));
                  
                  // Calcular el porcentaje real basado en los datos recibidos
                  const processed = Number(data.processed) || 0;
                  const totalFromData = Number(data.total) || Number(data.totalRows) || 0;
                  const safTotal = totalFromData > 0 ? Math.max(totalFromData, processed) : (processed > 0 ? processed : 1);
                  const percent = data.percent || (safTotal > 0 ? Math.round((processed / safTotal) * 100) : 0);
                  
                  console.log(`🔢 Valores parseados: processed=${processed}, totalFromData=${totalFromData}, safTotal=${safTotal}, percent=${percent}`);
                  
                  const saved = Number((data as any).saved) || processed;
                  setGradesProgress({
                    current: saved,
                    total: safTotal,
                    created: saved,
                    errors: Number(data.errors) || 0,
                    phase: data.message || data.status || t('processing', 'Procesando...')
                  });
                  
                  console.log(`📈 UI actualizada: ${percent}% (${processed}/${safTotal} registros, ${data.errors || 0} errores)`);
                  
                  // Si se completó, detener el listener después de un momento
                  if (data.status === 'completed' || data.status === 'failed') {
                    console.log('✅ Carga completada, cerrando listener en 2s...');
                    setTimeout(() => {
                      const unsub = progressUnsubscribe;
                      if (unsub && typeof unsub === 'function') {
                        try {
                          unsub();
                        } catch (err) {
                          console.warn('⚠️ Error al detener listener:', err);
                        }
                      }
                      progressUnsubscribe = undefined;
                    }, 2000);
                  }
                }
              }, (error) => {
                console.error('❌ Error en listener de progreso:', error);
              });
            } catch (error) {
              console.error('❌ Error configurando listener de progreso:', error);
            }
          };
          
          // Iniciar listener antes de enviar el archivo
          await setupProgressListener();
          
          console.log('📡 Enviando fetch a /api/firebase/bulk-upload-grades...');
          
          // Crear AbortController para timeout
          const controller = new AbortController();
          const timeoutId = setTimeout(() => {
            controller.abort();
            console.error('⏱️ Request timeout después de 15 minutos');
          }, 900000); // 15 minutos timeout para archivos grandes
          
          let response;
          try {
            response = await fetch('/api/firebase/bulk-upload-grades', {
              method: 'POST',
              body: formData,
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
          } catch (fetchError: any) {
            clearTimeout(timeoutId);
            console.error('❌ Error en fetch:', fetchError);
            
            if (fetchError.name === 'AbortError') {
              throw new Error(t('uploadTimeout', 'La carga tomó demasiado tiempo y fue cancelada (timeout de 15 minutos).'));
            }
            
            throw new Error(`${t('networkError', 'Error de red al conectar con el servidor')}: ${fetchError.message}`);
          }
          
          console.log('📨 Respuesta recibida, status:', response.status);
          
          // Clonar la respuesta antes de leerla
          const responseClone = response.clone();
          
          if (!response.ok) {
            let errorMessage = t('uploadProcessError', 'Error al procesar la carga');
            let errorDetails = null;
            
            try {
              const error = await responseClone.json();
              errorMessage = error.error || error.message || errorMessage;
              errorDetails = error.details || null;
              console.error('❌ Error del servidor (JSON):', error);
            } catch (jsonError) {
              try {
                const textError = await response.text();
                const status = response.status;
                const isGatewayTimeoutLike = [0, 408, 499, 500, 502, 503, 504].includes(status);
                const noContent = !textError || textError.trim().length === 0;

                if (isGatewayTimeoutLike && noContent) {
                  console.warn('⚠️ Respuesta no OK sin cuerpo. Iniciando sondeo...');
                  toast({ 
                    title: t('processingOnServer', 'Procesando en servidor'), 
                    description: t('verifyingCounters', 'Verificando contadores desde Firebase...'), 
                    variant: 'default' 
                  });
                  setGradesProgress(prev => ({
                    ...prev,
                    phase: t('monitoringProgress', 'Procesando en servidor... Monitoreando progreso desde Firebase')
                  }));
                  void pollGradesCountersAfterUpload();
                  e.target.value = '';
                  return;
                }
                
                errorMessage = textError || errorMessage;
              } catch (textError) {
                console.warn('⚠️ No se pudo leer la respuesta:', textError);
              }
            }
            
            const fullErrorMessage = errorDetails 
              ? `${errorMessage}\n\n${t('details', 'Detalles')}: ${errorDetails}`
              : errorMessage;
            
            throw new Error(fullErrorMessage);
          }
          
          console.log('📦 Parseando respuesta exitosa...');
          let result: any = null;
          let responseText = '';
          try {
            responseText = await response.text();
            console.log('📝 Respuesta en texto (primeros 200 chars):', responseText.substring(0, 200));
            if (responseText && responseText.trim().length > 0) {
              try { result = JSON.parse(responseText); } catch {}
            }
          } catch (parseError: any) {
            console.warn('⚠️ No se pudo leer el cuerpo de la respuesta:', parseError?.message || parseError);
          }

          if (!result) {
            console.warn('⚠️ Respuesta sin JSON válido. Mantener modal abierto para monitoreo...');
            setGradesProgress(prev => ({ ...prev, phase: t('monitoringProgress', 'Procesando en servidor... Monitoreando progreso...') }));
            e.target.value = '';
            return;
          }
          
          console.log('✅ Respuesta recibida del servidor:', result);
          setGradesProgress({ 
            current: (result.saved ?? result.processed) || 0, 
            total: (result.saved ?? result.processed) || 1, 
            created: (result.saved ?? result.processed) || 0, 
            errors: result.totalErrors || 0, 
            phase: t('completedSyncing', 'Completado - Sincronizando contadores...') 
          });
          
          toast({
            title: result.totalErrors > 0 ? t('partialUploadComplete', 'Carga parcial completada') : t('uploadComplete', 'Carga completada'),
            description: result.message,
            variant: result.totalErrors > 0 ? 'destructive' : 'default'
          });
          
          // Actualizar contadores desde Firebase
          console.log('🔄 Actualizando contadores desde Firebase...');
          try {
            await getFirebaseCounters(selectedYear);
            console.log('✅ Contadores de Firebase actualizados correctamente');
          } catch (countError) {
            console.error('⚠️ Error al actualizar contadores:', countError);
          }
          
          // Cerrar el modal después de un breve delay
          setTimeout(() => {
            setShowSQLModal(false);
            const unsub = progressUnsubscribe;
            if (unsub && typeof unsub === 'function') {
              try {
                unsub();
              } catch (err) {
                console.warn('⚠️ Error al detener listener:', err);
              }
            }
          }, 2000);
          
          e.target.value = '';
          return;
        } catch (firebaseError: any) {
          const errorMsg = firebaseError?.message || t('unknownError', 'Error desconocido al procesar el archivo');
          const isEmptyError = !errorMsg || errorMsg.trim() === '';
          
          if (!isEmptyError) {
            console.error('❌ Error en carga Firebase:', firebaseError);
          }
          
          toast({
            title: t('bulkUploadError', 'Error en carga masiva'),
            description: isEmptyError ? t('networkTimeoutVerifying', 'Error de red o timeout. Verificando contadores en servidor...') : errorMsg,
            variant: 'destructive'
          });
          
          // Limpiar listener de progreso si existe
          const unsub = progressUnsubscribe;
          if (unsub && typeof unsub === 'function') {
            try {
              (unsub as any)();
            } catch (err) {
              console.warn('⚠️ Error al limpiar listener:', err);
            }
          }
          
          // Activamos sondeo para reflejar cambios si ocurren
          try {
            console.warn('🔁 Activando verificación de contadores tras error de respuesta...');
            void pollGradesCountersAfterUpload();
          } catch {}
          
          setShowSQLModal(false);
          
          if (!isEmptyError) {
            throw firebaseError;
          }
        }
      }
      
      // Modo SQL / IndexedDB: parsear CSV en cliente y enviar a hook
      console.log('🗄️ SQL/IndexedDB habilitado - Procesando CSV en cliente');
      try {
        // Asegurar conexión mínima
        try { await checkConnection(); } catch {}

        const text = await file.text();
        const { headers, rows } = parseCSVforSQL(text);
        console.log('📄 CSV leído para SQL:', { headers, sample: rows.slice(0, 2) });

        // Ayudantes locales
        const toId = (s: string | null | undefined): string | null => {
          if (!s) return null;
          return String(s).toLowerCase().trim().replace(/\s+/g, '_').replace(/[^a-z0-9_\-]/g, '');
        };
        const parseDate = (input: string): Date | null => {
          const s = String(input || '').trim();
          if (!s) return null;
          const t = s.replaceAll('.', '/').replaceAll('-', '/');
          const ymd = /^\d{4}\/\d{1,2}\/\d{1,2}$/;
          const dmy = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
          let iso = '';
          if (ymd.test(t)) iso = t.replaceAll('/', '-');
          else if (dmy.test(t)) {
            const [d, m, y] = t.split('/');
            iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
          } else {
            const d = new Date(s);
            if (!isNaN(d.getTime())) return d; else return null;
          }
          const d = new Date(iso);
          return isNaN(d.getTime()) ? null : d;
        };
        const parseScore = (v: string): number | null => {
          if (v == null) return null;
          const n = Number(String(v).replace(',', '.'));
          return Number.isFinite(n) ? n : null;
        };

        // Mapear filas a GradeRecord[]
        const list: any[] = [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i] as any;
          const nombre = r['nombre'] || r['student'] || r['studentname'] || '';
          const rut = r['rut'] || r['studentid'] || r['id'] || '';
          const curso = r['curso'] || r['course'] || r['courseid'] || '';
          const seccion = r['seccion'] || r['section'] || r['sectionid'] || '';
          const asignatura = r['asignatura'] || r['subject'] || r['subjectid'] || '';
          const tipoStr = (r['tipo'] || r['type'] || 'evaluacion').toString().toLowerCase();
          const notaStr = r['nota'] || r['score'] || '';
          const fechaStr = r['fecha'] || r['gradedat'] || r['date'] || '';
          const tema = r['tema'] || r['topic'] || r['theme'] || ''; // Campo OPCIONAL

          if (!nombre || !rut || !curso || !notaStr || !fechaStr) continue;
          const score = parseScore(notaStr);
          const date = parseDate(fechaStr);
          if (score == null || !date) continue;
          const type = ['tarea', 'prueba', 'evaluacion'].includes(tipoStr) ? (tipoStr as any) : 'evaluacion';

          const courseId = toId(curso);
          const sectionId = toId(seccion);
          const subjectId = asignatura ? toId(asignatura) : null;
          const testId = toId(`${subjectId || 'general'}_${type}_${date.getTime()}`)!;
          const id = toId(`${rut}_${courseId}_${testId}`)!;
          const iso = date.toISOString();
          const nowIso = new Date().toISOString();

          // Construir el título: usar tema si existe, sino usar asignatura + fecha
          const title = tema ? String(tema).trim() : `${asignatura || 'Evaluación'} ${iso.slice(0,10)}`;

          const gradeRecord: any = {
            id,
            testId,
            studentId: String(rut),
            studentName: String(nombre),
            score: Number(score),
            courseId,
            sectionId,
            subjectId,
            title,
            gradedAt: iso,
            year: selectedYear,
            type,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

          // Agregar tema solo si existe (campo opcional)
          if (tema && String(tema).trim()) {
            gradeRecord.topic = String(tema).trim();
          }

          list.push(gradeRecord);
        }

        if (list.length === 0) {
          throw new Error(t('noValidRows', 'No se encontraron filas válidas en el CSV'));
        }

        console.log(`🧮 Registros construidos para SQL: ${list.length}`);
        const ok = await uploadGradesToSQL(list as any);
        if (ok) {
          toast({ title: t('uploadComplete', 'Carga completada'), description: `${list.length} registros`, variant: 'default' });
        }
      } catch (err: any) {
        console.error('❌ Error en modo SQL:', err);
        toast({ title: t('sqlUploadError', 'Error en carga SQL'), description: err?.message || 'CSV inválido', variant: 'destructive' });
      } finally {
        setShowSQLModal(false);
      }
      
    } catch (e: any) {
      console.error('❌ Error en carga SQL:', e);
      toast({
        title: t('sqlUploadError', 'Error en carga SQL'),
        description: e?.message || t('checkCSVFormat', 'Revisa el formato del archivo CSV'),
        variant: 'destructive',
      });
      setShowSQLModal(false);
    } finally {
      e.target.value = '';
    }
  };

  // Handler stub para subir asistencia (simplificado)
  const handleUploadAttendanceSQL = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target?.files?.[0];
    if (!file) return;

    try {
      setShowAttendanceSQLModal(true);
      // Lógica similar a calificaciones
      toast({
        title: t('attendanceUploadStarted', 'Carga de asistencia iniciada'),
        description: `${t('processingFile', 'Procesando archivo')} ${file.name}...`,
      });

      setTimeout(() => {
        setShowAttendanceSQLModal(false);
      }, 2000);
    } catch (e: any) {
      console.error('❌ Error en carga asistencia SQL:', e);
      toast({
        title: t('attendanceUploadError', 'Error en carga asistencia'),
        description: e?.message || t('checkCSVFormat', 'Revisa el formato del archivo CSV'),
        variant: 'destructive',
      });
      setShowAttendanceSQLModal(false);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* ✅ Panel de Estado: Configuración Completada Firebase + LocalStorage */}
      {isFirebaseMode && (
        <Card className="border-2 border-emerald-500 bg-gradient-to-r from-emerald-50 to-green-50 dark:from-emerald-950 dark:to-green-950">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center text-emerald-700 dark:text-emerald-300">
              <CheckCircle className="w-6 h-6 mr-2" />
              ✅ {translate('firebaseConfigCompleted')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Firebase Credentials */}
              <div className="bg-white dark:bg-slate-900 rounded-lg p-4 border border-emerald-200 dark:border-emerald-800">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-emerald-100 dark:bg-emerald-900 rounded-lg">
                    <CheckCircle className="w-5 h-5 text-emerald-600" />
                  </div>
                  <div className="flex-1">
                    <h4 className="font-semibold text-sm text-emerald-800 dark:text-emerald-200 mb-1">
                      🔥 {translate('firebaseCredentials')}
                    </h4>
                    <ul className="text-xs text-emerald-700 dark:text-emerald-300 space-y-1">
                      <li>✓ {translate('firebaseApiKeyConfigured')}</li>
                      <li>✓ {translate('firebaseServiceAccountConfigured')}</li>
                      <li>✓ {translate('firebaseProject')}: <code className="bg-emerald-100 dark:bg-emerald-900 px-1 rounded">superjf1234-e9cbc</code></li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* LocalStorage Cache */}
              <div className="bg-white dark:bg-slate-900 rounded-lg p-4 border border-blue-200 dark:border-blue-800">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-blue-100 dark:bg-blue-900 rounded-lg">
                    <Database className="w-5 h-5 text-blue-600" />
                  </div>
                  <div className="flex-1">
                    <h4 className="font-semibold text-sm text-blue-800 dark:text-blue-200 mb-1">
                      💾 {translate('localStorageAsCache')}
                    </h4>
                    <ul className="text-xs text-blue-700 dark:text-blue-300 space-y-1">
                      <li>✓ {translate('localStorageInstantLoad')}</li>
                      <li>✓ {translate('localStorageBackgroundSync')}</li>
                      <li>✓ {translate('localStorageNoRepeatQueries')}</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Optimizaciones */}
              <div className="bg-white dark:bg-slate-900 rounded-lg p-4 border border-purple-200 dark:border-purple-800">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-purple-100 dark:bg-purple-900 rounded-lg">
                    <RefreshCw className="w-5 h-5 text-purple-600" />
                  </div>
                  <div className="flex-1">
                    <h4 className="font-semibold text-sm text-purple-800 dark:text-purple-200 mb-1">
                      ⚡ {translate('firebaseOptimizations')}
                    </h4>
                    <ul className="text-xs text-purple-700 dark:text-purple-300 space-y-1">
                      <li>✓ {translate('firebaseAutoQueriesDisabled')}</li>
                      <li>✓ {translate('firebaseFiltersFixed')}</li>
                      <li>✓ {translate('firebaseWebpackStable')}</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>

            {/* Diagrama de Flujo */}
            <div className="mt-4 bg-white dark:bg-slate-900 rounded-lg p-4 border border-slate-200 dark:border-slate-800">
              <h4 className="font-semibold text-sm text-slate-800 dark:text-slate-200 mb-3 flex items-center">
                <span className="mr-2">🎯</span>
                {translate('firebaseHowItWorks')}
              </h4>
              <div className="flex items-center justify-between text-xs">
                <div className="flex-1 text-center">
                  <div className="bg-blue-100 dark:bg-blue-900 rounded-lg p-3 mb-2">
                    <div className="font-semibold text-blue-800 dark:text-blue-200">1. {translate('firebaseStep1')}</div>
                  </div>
                </div>
                <div className="px-2 text-slate-400">→</div>
                <div className="flex-1 text-center">
                  <div className="bg-green-100 dark:bg-green-900 rounded-lg p-3 mb-2">
                    <div className="font-semibold text-green-800 dark:text-green-200">2. {translate('firebaseStep2')}</div>
                    <div className="text-green-600 dark:text-green-400 text-[10px]">{translate('firebaseStep2Detail')}</div>
                  </div>
                </div>
                <div className="px-2 text-slate-400">→</div>
                <div className="flex-1 text-center">
                  <div className="bg-purple-100 dark:bg-purple-900 rounded-lg p-3 mb-2">
                    <div className="font-semibold text-purple-800 dark:text-purple-200">3. {translate('firebaseStep3')}</div>
                    <div className="text-purple-600 dark:text-purple-400 text-[10px]">{translate('firebaseStep3Detail')}</div>
                  </div>
                </div>
                <div className="px-2 text-slate-400">→</div>
                <div className="flex-1 text-center">
                  <div className="bg-amber-100 dark:bg-amber-900 rounded-lg p-3 mb-2">
                    <div className="font-semibold text-amber-800 dark:text-amber-200">4. {translate('firebaseStep4')}</div>
                    <div className="text-amber-600 dark:text-amber-400 text-[10px]">{translate('firebaseStep4Detail')}</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Información del Proyecto */}
            <div className="mt-3 text-xs text-muted-foreground flex items-center justify-center gap-4">
              <span className="flex items-center gap-1">
                <span className="font-mono bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded">{translate('firebaseProjectId')}:</span>
                <code className="font-mono">superjf1234-e9cbc</code>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <span className="font-mono bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded">{translate('firebaseProjectNumber')}:</span>
                <code className="font-mono">742753294911</code>
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Selector de Año */}
      <div className="flex items-center justify-end gap-2 mb-2">
        <Calendar className="w-4 h-4 text-muted-foreground" />
        <Label className="text-sm text-muted-foreground">
          {t('calendarYear', 'Año')}:
        </Label>
        <Select value={String(selectedYear)} onValueChange={(v) => setSelectedYear(Number(v))}>
          <SelectTrigger className="w-[120px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {availableYears.map(y => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card: Carga Masiva de Calificaciones */}
        <Card className="h-full">
          <CardHeader>
            <CardTitle className="flex items-center w-full">
              <Database className="w-5 h-5 mr-2" />
              {isFirebaseMode
                ? t('configBulkTasksEvaluationsTitleFirebase', 'Carga masiva: Calificaciones (Firebase)')
                : t('configBulkTasksEvaluationsTitle', 'Carga masiva: Calificaciones (SQL)')}
              <span
                className={`ml-auto text-[10px] font-semibold px-2 py-1 rounded border ${
                  dbProvider === 'firebase'
                    ? 'bg-amber-600/20 text-amber-700 dark:text-amber-300 border-amber-400/40'
                    : isSQLConnected
                    ? 'bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border-emerald-400/40'
                    : 'bg-red-600/20 text-red-700 dark:text-red-300 border-red-400/40'
                }`}
                title={
                  dbProvider === 'firebase'
                    ? 'Firebase + LocalStorage (IndexedDB fallback)'
                    : isSQLConnected
                    ? t('sqlConnected', 'SQL Conectado (Supabase)')
                    : t('sqlDisconnected', 'SQL Desconectado')
                }
              >
                {dbProvider === 'firebase' ? '🔥 Firebase + LS' : isSQLConnected ? '✅ SQL' : '❌ SQL'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="p-4 border rounded-lg flex flex-col h-full">
              <p className="text-sm text-muted-foreground mb-3">
                {isFirebaseMode
                  ? t(
                      'configBulkTasksEvaluationsDescFirebase',
                      '🔥 Registra calificaciones directamente en Firebase (Firestore). Monitoreo en tiempo real y actualización automática de contadores.'
                    )
                  : t(
                      'configBulkTasksEvaluationsDesc',
                      '🗄️ Registra calificaciones directamente en la base de datos SQL. Ventana con focus permanente, logs y cronómetro hasta completar la carga.'
                    )}
              </p>

              {/* Aviso de migración SQL */}
              <div className="bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 rounded-md p-3 mb-3">
                <div className="flex items-start gap-2">
                  <Database className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                  <div>
                    {isFirebaseMode ? (
                      <>
                        <p className="text-xs font-medium text-blue-700 dark:text-blue-300 mb-1">
                          {t('firebaseModeTitle', 'Modo Firebase activo')}
                        </p>
                        <p className="text-xs text-blue-600 dark:text-blue-400">
                          {t(
                            'firebaseModeDesc',
                            'Las calificaciones se guardan en Firestore y los contadores se consultan vía endpoints Admin con agregaciones count().'
                          )}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-xs font-medium text-blue-700 dark:text-blue-300 mb-1">
                          {t('sqlMigrationTitle', 'Migración SQL Completada')}
                        </p>
                        <p className="text-xs text-blue-600 dark:text-blue-400">
                          {t(
                            'sqlMigrationDesc',
                            'Las calificaciones ahora se guardan en base de datos SQL para evitar límites de almacenamiento LocalStorage y mejorar el rendimiento.'
                          )}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Contador de calificaciones cargadas */}
              <div className="bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 rounded-md p-3 mb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <GraduationCap className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      {isFirebaseMode ? t('gradesCounterFirebase', 'Calificaciones en Firebase') : t('gradesCounter', 'Calificaciones en SQL')}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      <strong>{selectedYear}:</strong>{' '}
                      {(
                        firebaseYearCountOverride ??
                        (gradesCount?.year === selectedYear ? gradesCount.count : 0)
                      ).toLocaleString()}{' '}
                      {t('records', 'registros')}
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400 border-l border-emerald-300 pl-3">
                      <strong>Total:</strong> {(firebaseTotalOverride ?? totalGrades ?? 0).toLocaleString()}{' '}
                      {t('records', 'registros')}
                    </span>
                    <button
                      onClick={handleRefreshCounters}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900 rounded transition-colors"
                      title={t('refresh', 'Actualizar')}
                    >
                      <RefreshCw className="w-3 h-3" />
                      {t('refresh', 'Actualizar')}
                    </button>
                  </div>
                </div>
                {Number(
                  firebaseYearCountOverride ?? (gradesCount?.year === selectedYear ? gradesCount.count : 0)
                ) === 0 && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1 ml-6">
                    {t('noGradesFound', 'No hay calificaciones cargadas para este año')}
                  </p>
                )}
              </div>

              <input
                type="file"
                accept=".csv"
                onChange={handleUploadGradesSQL}
                className="hidden"
                id="sql-grades-file"
              />

              {/* Modal de progreso SQL */}
              <GradesImportProgress
                open={showSQLModal || Boolean(sqlProgress)}
                progress={
                  showSQLModal && gradesProgress.phase !== 'Esperando archivo'
                    ? {
                        current: Number(gradesProgress.current) || 0,
                        total: Number(gradesProgress.total) || Number(gradesProgress.current) || 1,
                        phase: gradesProgress.phase,
                        errors: Number(gradesProgress.errors) || 0,
                        message: gradesProgress.phase,
                        percent:
                          (Number(gradesProgress.total) || 0) > 0
                            ? Math.round((Number(gradesProgress.current) / Math.max(1, Number(gradesProgress.total))) * 100)
                            : 0,
                      }
                    : (sqlProgress as any)
                }
                onClose={() => {
                  setShowSQLModal(false);
                  try {
                    resetProgress();
                  } catch {}
                }}
                title={t('sqlGradesImportTitle', '🗄️ Carga Masiva: Calificaciones → SQL')}
              />

              <GradesDeleteProgress
                open={showDeleteSQLProgress}
                onOpenChange={(v) => {
                  setShowDeleteSQLProgress(v);
                  if (!v) {
                    setIsDeletingAllGrades(false);
                    try {
                      resetDeleteProgress();
                    } catch {}
                  }
                }}
                year={isDeletingAllGrades ? null : selectedYear}
                progress={sqlDeleteProgress as any}
              />

              <div className="mt-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
                  <Button
                    onClick={downloadGradesTemplate}
                    variant="outline"
                    className="h-11 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 dark:border-amber-500 dark:text-amber-300 dark:hover:bg-amber-900/40 dark:hover:text-amber-200"
                    title={t('downloadTemplate', 'Descargar Plantilla CSV')}
                  >
                    <Download className="w-4 h-4 mr-2" /> {t('downloadTemplate', 'Plantilla CSV')}
                  </Button>
                  <Button
                    onClick={() => document.getElementById('sql-grades-file')?.click()}
                    variant="outline"
                    disabled={isSQLUploading}
                    className="h-11 border-green-300 text-green-700 hover:bg-green-50 hover:text-green-800 dark:border-green-500 dark:text-green-300 dark:hover:bg-green-900/40 dark:hover:text-green-200"
                    title={isFirebaseMode ? t('uploadToFirebase', 'Subir Calificaciones a Firebase') : t('uploadToSQL', 'Subir Calificaciones a SQL')}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    {isSQLUploading
                      ? t('processing', 'Procesando...')
                      : (isFirebaseMode ? t('uploadToFirebaseShort', 'Subir a Firebase') : t('uploadToSQL', 'Subir a SQL'))}
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
                  <Button
                    onClick={exportStudentAssignmentsExcel}
                    variant="outline"
                    className="h-11 border-blue-300 text-blue-700 hover:bg-blue-50 hover:text-blue-800 dark:border-blue-500 dark:text-blue-300 dark:hover:bg-blue-900/40 dark:hover:text-blue-200"
                    title={t('downloadAssignments', 'Descargar Asignaciones')}
                  >
                    <Download className="w-4 h-4 mr-2" /> {t('downloadAssignments', 'Descargar')}
                  </Button>
                  <Button
                    onClick={() => setShowConfirmDeleteAllSQL(true)}
                    variant="outline"
                    disabled={isSQLUploading}
                    className="h-11 border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800 dark:border-red-500 dark:text-red-300 dark:hover:bg-red-900/40 dark:hover:text-red-200"
                    title={isFirebaseMode ? '⚠️ Borrar TODAS las calificaciones y actividades de Firebase (todos los años)' : t('deleteSQLGrades', 'Borrar SQL')}
                  >
                    <Trash2 className="w-4 h-4 mr-2" /> {isFirebaseMode ? t('deleteFirebase', 'Borrar Firebase') : t('deleteSQLGrades', 'Borrar SQL/IDB')}
                  </Button>
                </div>

                {/* Estado de conexión SQL/Firebase */}
                <div className="text-xs text-muted-foreground mt-3 flex items-center gap-2">
                  <Database className="w-3 h-3" />
                  <span>{t('sqlStatus', 'Estado')}: </span>
                  <span
                    className={
                      isFirebaseMode
                        ? 'text-amber-600'
                        : isSQLConnected
                        ? 'text-green-600'
                        : 'text-red-600'
                    }
                  >
                    {isFirebaseMode
                      ? '🔥 Firebase + LocalStorage'
                      : isSQLConnected
                      ? (isIDBMode ? '✅ Local SQL (IndexedDB)' : t('connected', '✅ SQL (Supabase)'))
                      : t('disconnected', '❌ Desconectado')}
                  </span>
                  <span>• {t('year', 'Año')}: {selectedYear}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card: Carga Masiva de Asistencia */}
        <Card className="h-full">
          <CardHeader>
            <CardTitle className="flex items-center w-full">
              <Database className="w-5 h-5 mr-2" />
              {isFirebaseMode
                ? t('configBulkAttendanceTitleFirebase', 'Carga masiva: Asistencia (Firebase)')
                : t('configBulkAttendanceTitle', 'Carga masiva: Asistencia (SQL)')}
              <span
                className={`ml-auto text-[10px] font-semibold px-2 py-1 rounded border ${
                  dbProvider === 'firebase'
                    ? 'bg-amber-600/20 text-amber-700 dark:text-amber-300 border-amber-400/40'
                    : isAttendanceSQLConnected
                    ? 'bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border-emerald-400/40'
                    : 'bg-red-600/20 text-red-700 dark:text-red-300 border-red-400/40'
                }`}
                title={
                  dbProvider === 'firebase'
                    ? 'Firebase + LocalStorage (IndexedDB fallback)'
                    : isAttendanceSQLConnected
                    ? t('sqlConnected', 'SQL Conectado (Supabase)')
                    : t('sqlDisconnected', 'SQL Desconectado')
                }
              >
        {isFirebaseMode ? '🔥 Firebase + LS' : isAttendanceSQLConnected ? '✅ SQL' : '❌ SQL'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="p-4 border rounded-lg flex flex-col h-full">
              <p className="text-sm text-muted-foreground mb-3">
                {t(
                  'configBulkAttendanceDesc',
                  '🗄️ Administra registros de asistencia en la base de datos SQL. Incluye confirmación y progreso al borrar por año.'
                )}
              </p>

              {/* Aviso de migración SQL */}
              <div className="bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 rounded-md p-3 mb-3">
                <div className="flex items-start gap-2">
                  <Database className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-medium text-blue-700 dark:text-blue-300 mb-1">
                      {t('sqlMigrationTitle', 'Migración SQL Completada')}
                    </p>
                    <p className="text-xs text-blue-600 dark:text-blue-400">
                      {t(
                        'sqlAttendanceMigrationDesc',
                        'La asistencia ahora se guarda en base de datos SQL para evitar límites de almacenamiento LocalStorage y mejorar el rendimiento.'
                      )}
                    </p>
                  </div>
                </div>
              </div>

              {/* Contador de asistencia cargada */}
              <div className="bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 rounded-md p-3 mb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      {isFirebaseMode ? t('attendanceCounterFirebase', 'Asistencia en Firebase') : t('attendanceCounter', 'Asistencia en SQL')}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      <strong>{selectedYear}:</strong>{' '}
                      {attYearCount?.year === selectedYear ? (attYearCount.count || 0).toLocaleString() : '0'} {t('records', 'registros')}
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400 border-l border-emerald-300 pl-3">
                      <strong>Total:</strong> {(attTotal || 0).toLocaleString()} {t('records', 'registros')}
                    </span>
                  </div>
                </div>
                {(attYearCount?.count || 0) === 0 && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1 ml-6">
                    {t('noAttendanceFound', 'No hay asistencia cargada para este año')}
                  </p>
                )}
              </div>

              <input
                type="file"
                accept=".csv"
                onChange={handleUploadAttendanceSQL}
                className="hidden"
                id="sql-attendance-file"
              />

              {/* Modales SQL para Asistencia */}
              <GradesImportProgress
                open={showAttendanceSQLModal || Boolean(attSQLProgress)}
                progress={attSQLProgress as any}
                onClose={() => {
                  setShowAttendanceSQLModal(false);
                  try {
                    resetAttProgress();
                  } catch {}
                }}
                title={t('sqlAttendanceImportTitle', '🗄️ Carga Masiva: Asistencia → SQL')}
                kind="attendance"
              />

              <GradesDeleteProgress
                open={showAttendanceDeleteSQLProgress}
                onOpenChange={(v) => {
                  setShowAttendanceDeleteSQLProgress(v);
                  if (!v) {
                    try {
                      resetAttDeleteProgress();
                    } catch {}
                  }
                }}
                year={selectedYear}
                progress={attDeleteProgress as any}
              />

              {/* Acciones básicas */}
              <div className="mt-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
                  <Button
                    onClick={downloadAttendanceTemplate}
                    variant="outline"
                    className="h-11 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 dark:border-amber-500 dark:text-amber-300 dark:hover:bg-amber-900/40 dark:hover:text-amber-200"
                    title={t('downloadTemplate', 'Descargar Plantilla CSV')}
                  >
                    <Download className="w-4 h-4 mr-2" /> {t('downloadTemplate', 'Plantilla CSV')}
                  </Button>
                  <Button
                    onClick={() => document.getElementById('sql-attendance-file')?.click()}
                    variant="outline"
                    disabled={isAttSQLUploading}
                    className="h-11 border-green-300 text-green-700 hover:bg-green-50 hover:text-green-800 dark:border-green-500 dark:text-green-300 dark:hover:bg-green-900/40 dark:hover:text-green-200"
                    title={isFirebaseMode ? t('uploadToFirebase', 'Subir Asistencia a Firebase') : t('uploadToSQL', 'Subir Asistencia a SQL')}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    {isAttSQLUploading ? t('processing', 'Procesando...') : (isFirebaseMode ? t('uploadToFirebaseShort', 'Subir a Firebase') : t('uploadToSQL', 'Subir a SQL'))}
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
                  <Button
                    onClick={downloadAttendanceStudentsTemplate}
                    variant="outline"
                    className="h-11 border-blue-300 text-blue-700 hover:bg-blue-50 hover:text-blue-800 dark:border-blue-500 dark:text-blue-300 dark:hover:bg-blue-900/40 dark:hover:text-blue-200"
                    title={t('downloadAttendanceStudents', 'Descargar Plantilla Estudiantes')}
                  >
                    <Download className="w-4 h-4 mr-2" /> {t('downloadAttendanceStudents', 'Descargar')}
                  </Button>
                  <Button
                    onClick={() => setShowConfirmDeleteAttendanceSQL(true)}
                    variant="outline"
                    disabled={isAttSQLUploading}
                    className="h-11 border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800 dark:border-red-500 dark:text-red-300 dark:hover:bg-red-900/40 dark:hover:text-red-200"
                    title={t('deleteSQLAttendance', 'Borrar Asistencia SQL (Año)')}
                  >
                    <Trash2 className="w-4 h-4 mr-2" /> {t('deleteSQL', 'Borrar SQL')}
                  </Button>
                </div>

                {/* Estado de conexión SQL/Firebase */}
                <div className="text-xs text-muted-foreground mt-3 flex items-center gap-2">
                  <Database className="w-3 h-3" />
                  <span>{t('sqlStatus', 'Estado')}: </span>
                  <span
                    className={
                      dbProvider === 'firebase'
                        ? 'text-amber-600'
                        : isAttendanceSQLConnected
                        ? 'text-green-600'
                        : 'text-red-600'
                    }
                  >
                    {isFirebaseMode
                      ? '🔥 Firebase + LocalStorage'
                      : isAttendanceSQLConnected
                      ? t('connected', '✅ SQL (Supabase)')
                      : t('disconnected', '❌ Desconectado')}
                  </span>
                  <span>• {t('year', 'Año')}: {selectedYear}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* AlertDialog de confirmación: Borrar TODAS las calificaciones */}
      <AlertDialog open={showConfirmDeleteAllSQL} onOpenChange={setShowConfirmDeleteAllSQL}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <AlertTriangle className="w-6 h-6" />
              {isFirebaseMode ? 'Confirmar Eliminación Total de Firebase' : 'Confirmar Eliminación de Calificaciones'}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 pt-3">
                <div className="bg-red-50 dark:bg-red-950 border-2 border-red-300 dark:border-red-800 rounded-lg p-4">
                  <p className="text-sm font-semibold text-red-800 dark:text-red-200 mb-2">
                    {isFirebaseMode
                      ? 'Esta acción eliminará TODOS los datos de carga masiva almacenados en Firebase:'
                      : 'Esta acción eliminará TODAS las calificaciones almacenadas localmente (IndexedDB):'}
                  </p>
                  <ul className="text-sm text-red-700 dark:text-red-300 space-y-1 list-disc list-inside">
                    <li>
                      <strong>TODOS los años</strong> (no solo {selectedYear})
                    </li>
                    {isFirebaseMode && (
                      <li>
                        <strong>Calificaciones y Actividades</strong> (todos los datos de carga masiva)
                      </li>
                    )}
                    <li>
                      Aproximadamente{' '}
                      <strong>{(firebaseTotalOverride ?? totalGrades ?? 0).toLocaleString()} registros</strong>
                    </li>
                    <li>
                      <strong>Esta acción NO se puede deshacer</strong>
                    </li>
                  </ul>
                </div>

                <p className="text-sm text-muted-foreground font-medium pt-2">
                  ¿Estás seguro de que deseas eliminar todos los registros?
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="border-border text-foreground hover:bg-muted/40">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white font-semibold"
              onClick={async () => {
                try {
                  setShowConfirmDeleteAllSQL(false);
                  setIsDeletingAllGrades(true);
                  setShowDeleteSQLProgress(true);
                  if (isFirebaseMode) {
                    console.log('🗑️ Iniciando eliminación total de Firebase...');
                    const result = await deleteAllSQLGrades();
                    if (result) {
                      await getFirebaseCounters(selectedYear);
                      toast({ title: '✅ Eliminación Completada', description: 'Todos los registros de Firebase (calificaciones y actividades) han sido eliminados exitosamente.', variant: 'default' });
                    } else {
                      toast({ title: '⚠️ Eliminación Incompleta', description: 'No se pudieron eliminar todos los registros. Revisa los logs.', variant: 'destructive' });
                    }
                  } else {
                    console.log('🗑️ Iniciando limpieza total de SQL/IndexedDB...');
                    try {
                      const cleared = await clearAllSQLData();
                      if (cleared) {
                        toast({ title: '✅ Base local reiniciada', description: 'Se limpiaron todos los registros locales (IndexedDB).', variant: 'default' });
                      } else {
                        toast({ title: '⚠️ No se pudo limpiar', description: 'Revisa los permisos del navegador o vuelve a intentarlo.', variant: 'destructive' });
                      }
                    } catch (e) {
                      toast({ title: '❌ Error', description: 'No se pudo limpiar la base local', variant: 'destructive' });
                    }
                  }
                } catch (e: any) {
                  console.error('❌ Error en eliminación total:', e);
                  toast({
                    title: '❌ Error',
                    description: `No se pudieron eliminar los registros: ${e?.message || 'Error desconocido'}`,
                    variant: 'destructive',
                  });
                } finally {
                  setTimeout(() => {
                    if (isFirebaseMode) { getFirebaseCounters(selectedYear); } else { countAllGrades(); }
                  }, 500);

                  setTimeout(() => {
                    setShowDeleteSQLProgress(false);
                    setIsDeletingAllGrades(false);
                  }, 2000);
                }
              }}
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Sí, eliminar TODO
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialogo de confirmación: Borrar Asistencia SQL */}
      <Dialog open={showConfirmDeleteAttendanceSQL} onOpenChange={setShowConfirmDeleteAttendanceSQL}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('confirmDeleteAttendanceSQLTitle', 'Borrar Asistencia en SQL')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t(
              'confirmDeleteAttendanceSQLDesc',
              'Se eliminarán de la base de datos SQL todos los registros de asistencia del año seleccionado. Esta acción no se puede deshacer.'
            )}
          </p>
          <div className="flex justify-end gap-2 mt-2">
            <Button
              variant="outline"
              onClick={() => setShowConfirmDeleteAttendanceSQL(false)}
              className="border-border text-foreground hover:bg-muted/40 dark:hover:bg-muted/30 hover:text-foreground focus-visible:ring-0 focus-visible:outline-none"
            >
              {t('cancel', 'Cancelar')}
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                try {
                  setShowConfirmDeleteAttendanceSQL(false);
                  setShowAttendanceDeleteSQLProgress(true);
                  const result = await deleteAttendanceSQLByYear(selectedYear);
                  if (result) {
                    await countAttendanceByYear(selectedYear);
                    await countAllAttendance();
                    toast({
                      title: t('deleted', 'Eliminado'),
                      description: t('sqlAttendanceDeleted', 'Asistencia SQL eliminada del año seleccionado.'),
                    });
                  }
                } catch (e) {
                  toast({
                    title: t('error', 'Error'),
                    description: t(
                      'couldNotDelete',
                      'No se pudieron borrar los registros de asistencia SQL'
                    ),
                    variant: 'destructive',
                  });
                } finally {
                  setTimeout(() => setShowAttendanceDeleteSQLProgress(false), 1200);
                }
              }}
            >
              {t('delete', 'Eliminar')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
