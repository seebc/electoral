import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { sheetsClient } from '../sheetsClient';
import { readSpreadsheetMatrix } from '../utils/importRg';
import {
  analyzeEntityMatrix,
  type EntityImportAnalysis,
  type EntityImportCatalogs,
  type ImportEntityType,
} from '../utils/importEntities';

interface ImportarEntidadProps {
  entity: ImportEntityType;
  catalogs: EntityImportCatalogs;
  onImportComplete: () => Promise<void> | void;
  onBack: () => void;
}

type PreviewFilter = 'todos' | 'nuevo' | 'actualizar' | 'sin_cambios' | 'advertencias' | 'error';

const ENTITY_META: Record<
  ImportEntityType,
  {
    title: string;
    subtitle: string;
    sheet: string;
    keyField: string;
    idField: string;
    hint: string;
  }
> = {
  rutas: {
    title: 'Importar / Actualizar Rutas',
    subtitle: 'Carga archivos .xlsx o .csv para registrar rutas nuevas y actualizar cambios por nombre de ruta.',
    sheet: 'rutas',
    keyField: 'nombre_ruta',
    idField: 'id',
    hint: 'Columnas esperadas: RUTA, MUNICIPIO, DF, DL, CASILLAS, RG (nombre, ID o clave de elector).',
  },
  rc: {
    title: 'Importar / Actualizar Representantes de Casilla',
    subtitle: 'Carga archivos .xlsx o .csv para registrar nuevos RC y actualizar datos por Clave de Elector.',
    sheet: 'rc',
    keyField: 'clave_elector',
    idField: 'id',
    hint: 'Columnas esperadas: CARGO (RCP1/RCP2/RCS1), CLAVE, NOMBRE, PATERNO, MATERNO, CELULAR, SECCIÓN, CASILLA, DISTRITO FEDERAL, DISTRITO LOCAL, MUNICIPIO, RUTA, NÚMERO DE RUTA, CAPTURISTA, FECHA CAPTURA, BANCO, CLABE, CURP.',
  },
  casillas: {
    title: 'Importar / Actualizar Catálogo de Casillas',
    subtitle: 'Carga archivos .xlsx o .csv para dar de alta casillas nuevas o actualizar ubicación y distritos.',
    sheet: 'casillas',
    keyField: 'casilla_id',
    idField: 'casilla_id',
    hint: 'Columnas esperadas: CASILLA, MUNICIPIO, DF, DL, UBICACION (y opcionalmente CASILLA_ID).',
  },
};

export const ImportarEntidad: React.FC<ImportarEntidadProps> = ({
  entity,
  catalogs,
  onImportComplete,
  onBack,
}) => {
  const meta = ENTITY_META[entity];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [analysis, setAnalysis] = useState<EntityImportAnalysis | null>(null);
  const [filter, setFilter] = useState<PreviewFilter>('todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [updateExisting, setUpdateExisting] = useState(true);
  const [preserveExistingOnEmpty, setPreserveExistingOnEmpty] = useState(true);
  const [resultSummary, setResultSummary] = useState<{
    inserted: number;
    updated: number;
    unchanged: number;
  } | null>(null);

  const handleFile = async (file: File) => {
    setParsing(true);
    setResultSummary(null);
    try {
      const { sheetName, rows } = await readSpreadsheetMatrix(file);
      const parsed = analyzeEntityMatrix(entity, file.name, sheetName, rows, catalogs);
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
      return (
        r.title.toLowerCase().includes(q) ||
        r.subtitle.toLowerCase().includes(q) ||
        r.municipioLabel.toLowerCase().includes(q) ||
        r.extraLabel.toLowerCase().includes(q)
      );
    });
  }, [analysis, filter, searchTerm]);

  const handleExecuteImport = async () => {
    if (!analysis) return;
    const rowsToWrite = analysis.rows.filter(
      r => r.status === 'nuevo' || (updateExisting && r.status === 'actualizar')
    );
    if (rowsToWrite.length === 0) {
      toast.success('Todos los registros ya coinciden. No hay cambios nuevos por aplicar.');
      return;
    }

    const willUnchanged = analysis.rows.filter(r => r.status === 'sin_cambios').length;

    setImporting(true);
    try {
      const res = await sheetsClient.bulkUpsert(
        meta.sheet,
        meta.keyField,
        rowsToWrite.map(r => r.payload),
        {
          updateExisting,
          preserveExistingOnEmpty,
          idField: meta.idField,
          ...(entity === 'rc'
            ? {
                ensureHeaders: [
                  'curp',
                  'municipio_id',
                  'ruta',
                  'numero_ruta',
                  'fecha_captura',
                  'banco',
                  'clabe',
                ],
              }
            : {}),
        }
      );

      setResultSummary({
        inserted: res.inserted,
        updated: res.updated,
        unchanged: willUnchanged + res.unchanged,
      });
      toast.success(
        `Listo: ${res.inserted} nuevos, ${res.updated} actualizados, ${willUnchanged + res.unchanged} sin cambios`
      );
      setAnalysis(prev => {
        if (!prev) return prev;
        const nextRows = prev.rows.map(r =>
          r.status === 'error' ? r : { ...r, status: 'sin_cambios' as const, changedFields: [] }
        );
        return {
          ...prev,
          rows: nextRows,
          summary: {
            ...prev.summary,
            nuevos: 0,
            actualizar: 0,
            sinCambios: nextRows.filter(r => r.status === 'sin_cambios').length,
          },
        };
      });
      await onImportComplete();
    } catch (err: any) {
      toast.error('Error durante la importación: ' + (err?.message || ''));
    } finally {
      setImporting(false);
    }
  };

  const pendingCount = analysis
    ? analysis.summary.nuevos + (updateExisting ? analysis.summary.actualizar : 0)
    : 0;

  return (
    <div className="space-y-6 animate-fade-in-up">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="badge-info">Importación Masiva</span>
          </div>
          <h1 className="text-2xl font-bold text-surface-900">{meta.title}</h1>
          <p className="text-surface-500 text-sm mt-1">{meta.subtitle}</p>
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
        onDrop={e => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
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
            <p className="text-xs text-surface-500 mt-1">{meta.hint}</p>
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

      {resultSummary && (
        <div className="card p-5 border border-emerald-200 bg-emerald-50 space-y-1">
          <div className="flex items-center gap-2 text-emerald-800 font-semibold">
            <CheckCircle2 className="w-5 h-5" />
            Importación completada correctamente
          </div>
          <div className="text-sm text-emerald-900 flex flex-wrap gap-x-6 gap-y-1">
            <span><strong>Nuevos:</strong> {resultSummary.inserted}</span>
            <span><strong>Actualizados:</strong> {resultSummary.updated}</span>
            <span><strong>Sin cambios:</strong> {resultSummary.unchanged}</span>
          </div>
        </div>
      )}

      {analysis && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div className="card p-4">
              <p className="text-xs text-surface-500 font-medium">Total</p>
              <p className="text-2xl font-bold text-surface-900">{analysis.totalRows}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-emerald-700 font-medium">Nuevos</p>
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
              <p className="text-2xl font-bold text-amber-700">{analysis.summary.conAdvertencias}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-danger-600 font-medium">Errores</p>
              <p className="text-2xl font-bold text-danger-600">{analysis.summary.errores}</p>
            </div>
          </div>

          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {analysis.detectedColumns.map(col => (
                <span
                  key={`${col.index}-${col.rawHeader}`}
                  className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                    col.field
                      ? 'bg-inst-50 text-inst-700 border border-inst-200'
                      : 'bg-surface-100 text-surface-500 border border-surface-200'
                  }`}
                >
                  {col.rawHeader.replace(/\s+/g, ' ')}
                  {col.field ? ` → ${col.field}` : ' (ignorado)'}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-surface-100">
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-50">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-inst-600"
                  checked={updateExisting}
                  onChange={e => setUpdateExisting(e.target.checked)}
                />
                <span className="text-xs text-surface-700">
                  <strong className="block text-surface-900">Actualizar existentes</strong>
                  Solo actualiza los campos que hayan cambiado.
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
                  No borra campos existentes si vienen vacíos en el archivo.
                </span>
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={importing || pendingCount === 0}
                onClick={handleExecuteImport}
                className="btn-primary whitespace-nowrap disabled:opacity-50"
              >
                {importing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Importando...
                  </>
                ) : pendingCount === 0 ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Sin cambios nuevos por aplicar
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    Importar / Actualizar ({pendingCount})
                  </>
                )}
              </button>
            </div>
          </div>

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
                placeholder="Buscar en vista previa..."
                className="input-field pl-9 text-xs"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
          </div>

          <div className="table-wrapper overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Estado</th>
                  <th>Registro</th>
                  <th>Municipio / Distritos</th>
                  <th>Detalle</th>
                  <th>Observaciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.slice(0, 150).map(r => (
                  <tr key={`${r.rowNumber}-${r.matchKey}`}>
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
                          <span className="text-[10px] text-inst-700">
                            Cambios: {r.changedFields.map(c => c.label).join(', ')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-col">
                        <span className="font-semibold text-xs text-surface-800 uppercase">{r.title}</span>
                        <span className="text-[11px] font-mono text-surface-500">{r.subtitle}</span>
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-surface-700">{r.municipioLabel}</span>
                        <span className="text-[11px] text-surface-500">{r.distritosLabel}</span>
                      </div>
                    </td>
                    <td className="text-xs text-surface-600">{r.extraLabel}</td>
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
                    <td colSpan={6} className="text-center py-8 text-sm text-surface-400">
                      No hay registros que coincidan con el filtro seleccionado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
