import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { sheetsClient } from '../sheetsClient';
import {
  analyzeRgMatrix,
  downloadIncidenciasCsv,
  readSpreadsheetMatrix,
  type ImportAnalysisResult,
  type ImportCatalogs,
} from '../utils/importRg';

interface ImportarGeneralesProps {
  catalogs: ImportCatalogs;
  onImportComplete: () => Promise<void> | void;
  onBack: () => void;
}

type PreviewFilter = 'todos' | 'nuevo' | 'actualizar' | 'sin_cambios' | 'advertencias' | 'error';

export const ImportarGenerales: React.FC<ImportarGeneralesProps> = ({
  catalogs,
  onImportComplete,
  onBack,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [analysis, setAnalysis] = useState<ImportAnalysisResult | null>(null);
  const [filter, setFilter] = useState<PreviewFilter>('todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [resultSummary, setResultSummary] = useState<{
    rgInserted: number;
    rgUpdated: number;
    rgUnchanged: number;
    rgSkipped: number;
    rutasInserted: number;
    rutasUpdated: number;
    rutasUnchanged: number;
    addedHeaders: string[];
  } | null>(null);

  // Opciones recomendadas activas por defecto
  const [updateExisting, setUpdateExisting] = useState(true);
  const [syncRutas, setSyncRutas] = useState(true);
  const [preserveExistingOnEmpty, setPreserveExistingOnEmpty] = useState(true);

  const handleFile = async (file: File) => {
    setParsing(true);
    setResultSummary(null);
    try {
      const { sheetName, rows } = await readSpreadsheetMatrix(file);
      const parsed = analyzeRgMatrix(file.name, sheetName, rows, catalogs);
      setAnalysis(parsed);
      setFilter('todos');
      setSearchTerm('');
      toast.success(`Archivo analizado: ${parsed.totalRows} registros detectados`);
    } catch (err: any) {
      toast.error(err?.message || 'Error al leer el archivo');
      setAnalysis(null);
    } finally {
      setParsing(false);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const filteredRows = useMemo(() => {
    if (!analysis) return [];
    const q = searchTerm.trim().toLowerCase();
    return analysis.rows.filter(r => {
      if (filter === 'nuevo' && r.status !== 'nuevo') return false;
      if (filter === 'actualizar' && r.status !== 'actualizar') return false;
      if (filter === 'sin_cambios' && r.status !== 'sin_cambios') return false;
      if (filter === 'error' && r.status !== 'error') return false;
      if (filter === 'advertencias' && r.warnings.length === 0) return false;
      if (!q) return true;
      const fullName = `${r.nombre} ${r.apellido_paterno} ${r.apellido_materno}`.toLowerCase();
      return (
        fullName.includes(q) ||
        r.clave_elector.toLowerCase().includes(q) ||
        r.curp.toLowerCase().includes(q) ||
        r.ruta.toLowerCase().includes(q) ||
        r.municipio_nombre.toLowerCase().includes(q) ||
        r.telefono.includes(q)
      );
    });
  }, [analysis, filter, searchTerm]);

  const handleExecuteImport = async () => {
    if (!analysis) return;
    const validRows = analysis.rows.filter(r => r.status !== 'error');
    if (validRows.length === 0) {
      toast.error('No hay registros válidos para importar.');
      return;
    }

    const rgRowsToWrite = validRows.filter(
      r => r.status === 'nuevo' || (updateExisting && r.status === 'actualizar')
    );
    const rutaRowsToCheck = syncRutas
      ? validRows.filter(
          r =>
            r.ruta.trim().length > 0 &&
            (r.rutaStatus === 'nueva' || (updateExisting && r.rutaStatus === 'actualizar'))
        )
      : [];

    if (rgRowsToWrite.length === 0 && rutaRowsToCheck.length === 0) {
      toast.success('Todos los registros ya coinciden con la base de datos. No hay cambios nuevos por aplicar.');
      return;
    }

    const willUnchanged = validRows.filter(r => r.status === 'sin_cambios').length;

    setImporting(true);
    try {
      let rgInserted = 0;
      let rgUpdated = 0;
      let rgUnchanged = willUnchanged;
      let rgSkipped = 0;
      let addedHeaders: string[] = [];
      let latestRgRecords: any[] = catalogs.representantesGenerales;

      if (rgRowsToWrite.length > 0) {
        setProgressText(`Aplicando ${rgRowsToWrite.length} RG nuevos/modificados en hoja RG...`);
        const rgPayloads = rgRowsToWrite.map(r => ({
          df_id: r.df_id || '',
          dl_id: r.dl_id || '',
          dl_ids: r.dl_ids || '',
          municipio_id: r.municipio_id || '',
          ruta: r.ruta || '',
          clave_elector: r.clave_elector,
          curp: r.curp,
          numero_credencial: r.numero_credencial,
          cic: r.cic,
          seccion_id: r.seccion_id || '',
          nombre: r.nombre,
          apellido_paterno: r.apellido_paterno,
          apellido_materno: r.apellido_materno,
          calle: r.calle,
          num_ext: r.num_ext,
          num_int: r.num_int,
          colonia: r.colonia,
          codigo_postal: r.codigo_postal,
          telefono: r.telefono,
          correo_electronico: r.correo_electronico,
          fecha_captura: r.fecha_captura,
          banco: r.banco,
          clabe: r.clabe,
          capturado_por: r.capturado_por,
          capturista_id: 1,
        }));

        const rgResult = await sheetsClient.bulkUpsert('rg', 'clave_elector', rgPayloads, {
          updateExisting,
          preserveExistingOnEmpty,
          ensureHeaders: [
            'curp',
            'fecha_captura',
            'banco',
            'clabe',
            'municipio_id',
            'dl_ids',
            'ruta',
          ],
        });
        rgInserted = rgResult.inserted;
        rgUpdated = rgResult.updated;
        rgUnchanged += rgResult.unchanged;
        rgSkipped = rgResult.skipped;
        addedHeaders = rgResult.addedHeaders;
        latestRgRecords = rgResult.records;
      }

      let rutasInserted = 0;
      let rutasUpdated = 0;
      let rutasUnchanged = validRows.filter(r => r.rutaStatus === 'sin_cambios').length;

      if (syncRutas && rutaRowsToCheck.length > 0) {
        setProgressText(`Sincronizando ${rutaRowsToCheck.length} rutas nuevas/modificadas...`);
        const rgIdByClave = new Map<string, string>();
        for (const rec of latestRgRecords) {
          const clave = String(rec.clave_elector || '').trim().toUpperCase();
          if (clave) rgIdByClave.set(clave, String(rec.id || ''));
        }

        const rutaPayloads = rutaRowsToCheck.map(r => ({
          nombre_ruta: r.ruta,
          municipio_id: r.municipio_id || '',
          df_id: r.df_id || '',
          dl_id: r.dl_id || '',
          representante_general_id: rgIdByClave.get(r.clave_elector) || '',
          casillas_asignada: JSON.stringify(r.casillas_ids),
          casillas_asignadas: JSON.stringify(r.casillas_ids),
          capturista_id: 1,
        }));

        // Si algún RG cambió de ruta, limpiar su asignación en la ruta anterior
        const newRutaByRgId = new Map<string, string>();
        for (const p of rutaPayloads) {
          if (p.representante_general_id) {
            newRutaByRgId.set(String(p.representante_general_id), String(p.nombre_ruta).trim().toUpperCase());
          }
        }
        for (const oldRuta of catalogs.rutas) {
          const oldRgId = String(oldRuta.representante_general_id || '');
          const nextRutaName = oldRgId ? newRutaByRgId.get(oldRgId) : undefined;
          if (nextRutaName && nextRutaName !== String(oldRuta.nombre_ruta || '').trim().toUpperCase()) {
            rutaPayloads.push({
              nombre_ruta: oldRuta.nombre_ruta,
              municipio_id: String(oldRuta.municipio_id || ''),
              df_id: String((oldRuta as any).df_id || ''),
              dl_id: String((oldRuta as any).dl_id || ''),
              representante_general_id: '',
              casillas_asignada: JSON.stringify(oldRuta.casillas_asignada || []),
              casillas_asignadas: JSON.stringify(oldRuta.casillas_asignada || []),
              capturista_id: 1,
            });
          }
        }

        const rutasRes = await sheetsClient.bulkUpsert('rutas', 'nombre_ruta', rutaPayloads, {
          updateExisting,
          preserveExistingOnEmpty: true,
        });
        rutasInserted = rutasRes.inserted;
        rutasUpdated = rutasRes.updated;
        rutasUnchanged += rutasRes.unchanged;
      }

      setResultSummary({
        rgInserted,
        rgUpdated,
        rgUnchanged,
        rgSkipped,
        rutasInserted,
        rutasUpdated,
        rutasUnchanged,
        addedHeaders,
      });

      toast.success(
        `Listo: ${rgInserted} nuevos, ${rgUpdated} actualizados, ${rgUnchanged} sin cambios`
      );
      setAnalysis(prev => {
        if (!prev) return prev;
        const nextRows = prev.rows.map(r =>
          r.status === 'error'
            ? r
            : { ...r, status: 'sin_cambios' as const, changedFields: [], rutaStatus: r.ruta ? ('sin_cambios' as const) : ('ninguna' as const), rutaChangedFields: [] }
        );
        return {
          ...prev,
          rows: nextRows,
          summary: { ...prev.summary, nuevos: 0, actualizar: 0, sinCambios: nextRows.filter(r => r.status === 'sin_cambios').length },
        };
      });
      await onImportComplete();
    } catch (err: any) {
      toast.error('Error durante la importación: ' + (err?.message || ''));
    } finally {
      setImporting(false);
      setProgressText('');
    }
  };

  const hasIncidencias =
    !!analysis &&
    analysis.rows.some(
      r =>
        r.errors.length > 0 ||
        r.warnings.length > 0 ||
        r.casillas_faltantes.length > 0 ||
        r.casillas_fallback.length > 0
    );

  return (
    <div className="space-y-6 animate-fade-in-up">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="badge-info">Importación Masiva</span>
          </div>
          <h1 className="text-2xl font-bold text-surface-900">
            Importar / Actualizar Representantes Generales
          </h1>
          <p className="text-surface-500 text-sm mt-1">
            Carga archivos <span className="font-mono">.xlsx</span> o{' '}
            <span className="font-mono">.csv</span> para registrar nuevos RG y actualizar los
            existentes por Clave de Elector.
          </p>
        </div>
        <button onClick={onBack} className="btn-ghost whitespace-nowrap self-start sm:self-auto">
          <ArrowLeft className="w-4 h-4" />
          Volver al Listado
        </button>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={e => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => !importing && fileInputRef.current?.click()}
        className={`card p-8 border-2 border-dashed cursor-pointer transition-colors text-center ${
          dragging
            ? 'border-inst-500 bg-inst-50'
            : 'border-surface-300 hover:border-inst-400 hover:bg-surface-50'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.csv,.txt"
          className="hidden"
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = '';
          }}
        />
        <div className="flex flex-col items-center gap-3">
          {parsing ? (
            <Loader2 className="w-10 h-10 text-inst-600 animate-spin" />
          ) : (
            <FileSpreadsheet className="w-10 h-10 text-inst-600" />
          )}
          <div>
            <p className="text-sm font-semibold text-surface-800">
              {analysis
                ? `Archivo cargado: ${analysis.fileName} (${analysis.totalRows} filas)`
                : 'Arrastra tu archivo Excel (.xlsx) o CSV aquí, o haz clic para seleccionarlo'}
            </p>
            <p className="text-xs text-surface-500 mt-1">
              Reconoce encabezados con espacios (ej. <span className="font-mono">C L A V E</span>,{' '}
              <span className="font-mono">R U T A</span>), infiere DF desde la ruta y mapea{' '}
              <span className="font-mono">PLAYAS DE ROSARITO</span> →{' '}
              <span className="font-mono">ROSARITO</span>.
            </p>
          </div>
          <button
            type="button"
            className="btn-primary mt-1"
            onClick={e => {
              e.stopPropagation();
              if (!importing) fileInputRef.current?.click();
            }}
          >
            <Upload className="w-4 h-4" />
            {analysis ? 'Cambiar archivo' : 'Seleccionar archivo (.xlsx / .csv)'}
          </button>
        </div>
      </div>

      {/* Resultado post-importación */}
      {resultSummary && (
        <div className="card p-5 border border-emerald-200 bg-emerald-50 space-y-2">
          <div className="flex items-center gap-2 text-emerald-800 font-semibold">
            <CheckCircle2 className="w-5 h-5" />
            Importación completada correctamente
          </div>
          <div className="text-sm text-emerald-900 flex flex-wrap gap-x-6 gap-y-1">
            <span>
              <strong>RG nuevos:</strong> {resultSummary.rgInserted}
            </span>
            <span>
              <strong>RG actualizados:</strong> {resultSummary.rgUpdated}
            </span>
            <span>
              <strong>RG sin cambios:</strong> {resultSummary.rgUnchanged}
            </span>
            <span>
              <strong>Omitidos:</strong> {resultSummary.rgSkipped}
            </span>
            {syncRutas && (
              <>
                <span>
                  <strong>Rutas nuevas:</strong> {resultSummary.rutasInserted}
                </span>
                <span>
                  <strong>Rutas actualizadas:</strong> {resultSummary.rutasUpdated}
                </span>
                <span>
                  <strong>Rutas sin cambios:</strong> {resultSummary.rutasUnchanged}
                </span>
              </>
            )}
          </div>
          {resultSummary.addedHeaders.length > 0 && (
            <p className="text-xs text-emerald-700">
              Se agregaron automáticamente las columnas nuevas en la hoja RG:{' '}
              <span className="font-mono">{resultSummary.addedHeaders.join(', ')}</span>
            </p>
          )}
        </div>
      )}

      {analysis && (
        <>
          {/* KPI summary */}
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div className="card p-4">
              <p className="text-xs text-surface-500 font-medium">Total en archivo</p>
              <p className="text-2xl font-bold text-surface-900">{analysis.totalRows}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-emerald-700 font-medium">Nuevos RG</p>
              <p className="text-2xl font-bold text-emerald-700">{analysis.summary.nuevos}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-inst-700 font-medium">Con cambios</p>
              <p className="text-2xl font-bold text-inst-700">{analysis.summary.actualizar}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-surface-500 font-medium">Sin cambios</p>
              <p className="text-2xl font-bold text-surface-600">{analysis.summary.sinCambios}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-amber-700 font-medium">Advertencias</p>
              <p className="text-2xl font-bold text-amber-700">
                {analysis.summary.conAdvertencias}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-danger-600 font-medium">Errores</p>
              <p className="text-2xl font-bold text-danger-600">{analysis.summary.errores}</p>
            </div>
          </div>

          {/* Diagnóstico de casillas y columnas */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-surface-800">
                  Diagnóstico de Casillas y Opciones de Importación
                </h2>
                <p className="text-xs text-surface-500 mt-0.5">
                  Casillas en archivo: <strong>{analysis.summary.casillasTotales}</strong> ·
                  Coincidentes: <strong className="text-emerald-700">{analysis.summary.casillasCoincidentes}</strong>
                  {analysis.summary.casillasFallback > 0 && (
                    <>
                      {' '}
                      · Cruce alterno:{' '}
                      <strong className="text-amber-700">{analysis.summary.casillasFallback}</strong>
                    </>
                  )}
                  {' '}
                  · Faltantes en catálogo:{' '}
                  <strong className="text-amber-700">{analysis.summary.casillasFaltantes}</strong>
                </p>
              </div>
              {hasIncidencias && (
                <button
                  type="button"
                  onClick={() => downloadIncidenciasCsv(analysis)}
                  className="btn-ghost text-xs whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Descargar incidencias (.csv)
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {analysis.detectedColumns.map(col => (
                <span
                  key={`${col.index}-${col.rawHeader}`}
                  className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                    col.field
                      ? 'bg-inst-50 text-inst-700 border border-inst-200'
                      : 'bg-surface-100 text-surface-500 border border-surface-200'
                  }`}
                  title={col.rawHeader}
                >
                  {col.rawHeader.replace(/\s+/g, ' ')}
                  {col.field ? ` → ${col.field}` : ' (ignorado)'}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-surface-100">
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-50">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-inst-600"
                  checked={updateExisting}
                  onChange={e => setUpdateExisting(e.target.checked)}
                />
                <span className="text-xs text-surface-700">
                  <strong className="block text-surface-900">Actualizar existentes</strong>
                  Hace match por <span className="font-mono">clave_elector</span>.
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-50">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-inst-600"
                  checked={syncRutas}
                  onChange={e => setSyncRutas(e.target.checked)}
                />
                <span className="text-xs text-surface-700">
                  <strong className="block text-surface-900">Sincronizar RUTAS</strong>
                  Crea/actualiza la ruta y casillas en la hoja <span className="font-mono">RUTAS</span>.
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-50">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-inst-600"
                  checked={preserveExistingOnEmpty}
                  onChange={e => setPreserveExistingOnEmpty(e.target.checked)}
                />
                <span className="text-xs text-surface-700">
                  <strong className="block text-surface-900">Conservar datos previos</strong>
                  No borra campos existentes si vienen vacíos en el Excel.
                </span>
              </label>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
              <p className="text-xs text-surface-500">
                Se usará escritura por lote (1 solicitud de escritura por hoja). Requiere
                autorización de Google al confirmar.
              </p>
              {(() => {
                const pendingRg =
                  analysis.summary.nuevos + (updateExisting ? analysis.summary.actualizar : 0);
                const pendingRutas = syncRutas
                  ? analysis.rows.filter(
                      r =>
                        r.status !== 'error' &&
                        r.ruta.trim().length > 0 &&
                        (r.rutaStatus === 'nueva' ||
                          (updateExisting && r.rutaStatus === 'actualizar'))
                    ).length
                  : 0;
                const nothingToWrite = pendingRg === 0 && pendingRutas === 0;
                return (
                  <button
                    type="button"
                    disabled={importing || nothingToWrite}
                    onClick={handleExecuteImport}
                    className="btn-primary whitespace-nowrap disabled:opacity-50"
                  >
                    {importing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {progressText || 'Procesando...'}
                      </>
                    ) : nothingToWrite ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Sin cambios nuevos por aplicar
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        Importar / Actualizar ({pendingRg} RG{syncRutas ? `, ${pendingRutas} rutas` : ''})
                      </>
                    )}
                  </button>
                );
              })()}
            </div>
          </div>

          {/* Filtros y búsqueda de vista previa */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['todos', `Todos (${analysis.totalRows})`],
                  ['nuevo', `Nuevos (${analysis.summary.nuevos})`],
                  ['actualizar', `Con cambios (${analysis.summary.actualizar})`],
                  ['sin_cambios', `Sin cambios (${analysis.summary.sinCambios})`],
                  ['advertencias', `Advertencias (${analysis.summary.conAdvertencias})`],
                  ['error', `Errores (${analysis.summary.errores})`],
                ] as [PreviewFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    filter === key
                      ? 'bg-inst-600 text-white'
                      : 'bg-surface-100 text-surface-600 hover:bg-surface-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Buscar nombre, clave, CURP, ruta..."
                className="input-field pl-9 text-xs"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
          </div>

          {/* Tabla de vista previa */}
          <div className="table-wrapper overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Estado</th>
                  <th>Nombre / Clave / CURP</th>
                  <th>Ruta / Municipio</th>
                  <th>DF / DL</th>
                  <th>Casillas</th>
                  <th>Observaciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.slice(0, 150).map(r => (
                  <tr key={`${r.rowNumber}-${r.clave_elector}`}>
                    <td className="text-xs font-mono text-surface-500">{r.rowNumber}</td>
                    <td>
                      <div className="flex flex-col gap-1">
                        {r.status === 'nuevo' && <span className="badge-success w-fit">Nuevo</span>}
                        {r.status === 'actualizar' && <span className="badge-info w-fit">Actualizar</span>}
                        {r.status === 'sin_cambios' && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-surface-100 text-surface-600 w-fit">
                            Sin cambios
                          </span>
                        )}
                        {r.status === 'error' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-danger-50 text-danger-600 w-fit">
                            <XCircle className="w-3 h-3" /> Error
                          </span>
                        )}
                        {r.status === 'actualizar' && r.changedFields.length > 0 && (
                          <div className="text-[10px] text-inst-700 leading-snug max-w-[180px]">
                            Cambios: {r.changedFields.map(c => c.label).join(', ')}
                          </div>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-col">
                        <span className="font-semibold text-xs text-surface-800 uppercase">
                          {r.nombre} {r.apellido_paterno} {r.apellido_materno}
                        </span>
                        <span className="text-[11px] font-mono text-surface-500">
                          {r.clave_elector || 'SIN CLAVE'}
                        </span>
                        {r.curp && (
                          <span className="text-[10px] font-mono text-surface-400">{r.curp}</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-surface-800">{r.ruta || 'N/A'}</span>
                        <span className="text-[11px] text-surface-500">
                          {r.municipio_nombre || 'N/A'}
                          {r.seccion_id ? ` · Sec. ${r.seccion_id}` : ''}
                        </span>
                        {r.rutaStatus === 'actualizar' && (
                          <span className="text-[10px] text-inst-600">
                            Ruta a actualizar ({r.rutaChangedFields.map(c => c.label).join(', ')})
                          </span>
                        )}
                        {r.rutaStatus === 'sin_cambios' && (
                          <span className="text-[10px] text-surface-400">Ruta sin cambios</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        <span className="badge-info">DF {r.df_num ?? '?'}</span>
                        <span className="badge-success">DL {r.dl_ids || r.dl_num || '?'}</span>
                      </div>
                    </td>
                    <td className="text-xs">
                      <span className="font-semibold text-surface-800">
                        {r.casillas_ids.length}/{r.casillas_raw.length}
                      </span>
                      {r.casillas_faltantes.length > 0 && (
                        <div className="text-[10px] text-amber-700 mt-0.5">
                          Faltan: {r.casillas_faltantes.slice(0, 3).join(', ')}
                          {r.casillas_faltantes.length > 3
                            ? ` (+${r.casillas_faltantes.length - 3})`
                            : ''}
                        </div>
                      )}
                    </td>
                    <td className="text-[11px] max-w-xs">
                      {r.errors.length > 0 && (
                        <div className="text-danger-600 font-medium">{r.errors.join(' ')}</div>
                      )}
                      {r.warnings.length > 0 && (
                        <div className="text-amber-700 flex items-start gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{r.warnings.join(' ')}</span>
                        </div>
                      )}
                      {r.errors.length === 0 && r.warnings.length === 0 && (
                        <span className="text-emerald-700">OK</span>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center py-8 text-sm text-surface-400">
                      No hay registros que coincidan con el filtro seleccionado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {filteredRows.length > 150 && (
              <p className="text-xs text-surface-500 text-center py-3 border-t border-surface-100">
                Mostrando las primeras 150 de {filteredRows.length} filas en vista previa. La
                importación procesa todas las filas válidas.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
};
