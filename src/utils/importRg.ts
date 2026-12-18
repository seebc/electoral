import readXlsxFile from 'read-excel-file/browser';
import type {
  Casilla,
  DistritoFederal,
  DistritoLocal,
  Municipio,
  RepresentanteGeneral,
  Ruta,
  Seccion,
} from '../types';

export type ImportFieldKey =
  | 'estado'
  | 'cargo'
  | 'ruta'
  | 'municipio'
  | 'df'
  | 'dl'
  | 'casillas'
  | 'clave_elector'
  | 'apellido_paterno'
  | 'apellido_materno'
  | 'nombre'
  | 'telefono'
  | 'correo_electronico'
  | 'capturista'
  | 'fecha_captura'
  | 'banco'
  | 'clabe'
  | 'curp'
  | 'numero_credencial'
  | 'cic'
  | 'seccion_id'
  | 'calle'
  | 'num_ext'
  | 'num_int'
  | 'colonia'
  | 'codigo_postal';

export type ImportRowStatus = 'nuevo' | 'actualizar' | 'sin_cambios' | 'error';

export interface FieldChange {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
}

export interface ImportRowPreview {
  rowNumber: number;
  status: ImportRowStatus;
  existingRgId: number | null;
  existingRutaId: number | null;
  changedFields: FieldChange[];
  rutaStatus: 'nueva' | 'actualizar' | 'sin_cambios' | 'ninguna';
  rutaChangedFields: FieldChange[];
  clave_elector: string;
  curp: string;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string;
  telefono: string;
  correo_electronico: string;
  municipio_nombre: string;
  municipio_id: string;
  df_num: number | null;
  df_id: string;
  dl_num: number | null;
  dl_id: string;
  dl_ids: string;
  seccion_id: number;
  ruta: string;
  casillas_raw: string[];
  casillas_ids: number[];
  casillas_faltantes: string[];
  casillas_fallback: string[];
  capturado_por: string;
  fecha_captura: string;
  banco: string;
  clabe: string;
  numero_credencial: string;
  cic: string;
  calle: string;
  num_ext: string;
  num_int: string;
  colonia: string;
  codigo_postal: string;
  warnings: string[];
  errors: string[];
}

export interface ImportAnalysisResult {
  fileName: string;
  sheetName: string;
  totalRows: number;
  detectedColumns: { index: number; rawHeader: string; field: ImportFieldKey | null }[];
  rows: ImportRowPreview[];
  summary: {
    nuevos: number;
    actualizar: number;
    sinCambios: number;
    errores: number;
    conAdvertencias: number;
    casillasTotales: number;
    casillasCoincidentes: number;
    casillasFallback: number;
    casillasFaltantes: number;
    duplicadosEnArchivo: number;
  };
}

export interface ImportCatalogs {
  municipios: Municipio[];
  distritosFederales: DistritoFederal[];
  distritosLocales: DistritoLocal[];
  secciones: Seccion[];
  casillas: Casilla[];
  representantesGenerales: RepresentanteGeneral[];
  rutas: Ruta[];
}

const CLAVE_ELECTOR_REGEX = /^[A-Z]{6}\d{8}[HM]\d{3}$/;
const CURP_REGEX = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/;
const RUTA_PREFIX_REGEX = /^[A-Z]+-(\d{2})-(\d{2})/;

const MUNICIPALITY_ALIASES: Record<string, string> = {
  'PLAYAS DE ROSARITO': 'ROSARITO',
  'SAN QUINTÍN': 'SAN QUINTIN',
};

export function normalizeText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Normalizes letter-spaced Excel headers such as "D I S T R I T O S  F E D E R A L E S"
 * or "C L A V E" into compact ASCII lowercase keys ("distritosfederales", "clave").
 */
export function normalizeHeader(raw: unknown): string {
  return normalizeText(raw).replace(/[^A-Z0-9]/g, '').toLowerCase();
}

const HEADER_ALIASES: Record<string, ImportFieldKey> = {
  estado: 'estado',
  cargo: 'cargo',
  ruta: 'ruta',
  nombreruta: 'ruta',
  municipio: 'municipio',
  distritofederal: 'df',
  distritosfederales: 'df',
  df: 'df',
  dfid: 'df',
  distritolocal: 'dl',
  distritoslocales: 'dl',
  dl: 'dl',
  dlid: 'dl',
  casillas: 'casillas',
  casillasasignadas: 'casillas',
  clave: 'clave_elector',
  clavedeelector: 'clave_elector',
  claveelector: 'clave_elector',
  paterno: 'apellido_paterno',
  apellidopaterno: 'apellido_paterno',
  materno: 'apellido_materno',
  apellidomaterno: 'apellido_materno',
  nombre: 'nombre',
  nombres: 'nombre',
  celular: 'telefono',
  telefono: 'telefono',
  correo: 'correo_electronico',
  correoelectronico: 'correo_electronico',
  email: 'correo_electronico',
  capturista: 'capturista',
  capturadopor: 'capturista',
  fechacaptura: 'fecha_captura',
  banco: 'banco',
  clabe: 'clabe',
  curp: 'curp',
  numerocredencial: 'numero_credencial',
  nocredencial: 'numero_credencial',
  cic: 'cic',
  seccion: 'seccion_id',
  seccionid: 'seccion_id',
  calle: 'calle',
  numext: 'num_ext',
  numeroexterior: 'num_ext',
  numint: 'num_int',
  numerointerior: 'num_int',
  colonia: 'colonia',
  cp: 'codigo_postal',
  codigopostal: 'codigo_postal',
};

function mapHeaderToField(rawHeader: unknown): ImportFieldKey | null {
  const norm = normalizeHeader(rawHeader);
  return HEADER_ALIASES[norm] ?? null;
}

function normalizeMunicipioName(name: string): string {
  const norm = normalizeText(name).replace(/\s+/g, ' ');
  return MUNICIPALITY_ALIASES[norm] ?? norm;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const dd = String(value.getDate()).padStart(2, '0');
    const mm = String(value.getMonth() + 1).padStart(2, '0');
    const yyyy = value.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return String(value).trim();
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function parseCsvText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return [];
  const firstLine = lines[0];
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';
  return lines.map(l => parseCsvLine(l, delimiter));
}

export async function readSpreadsheetMatrix(file: File): Promise<{ sheetName: string; rows: string[][] }> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'csv' || ext === 'txt') {
    const text = await file.text();
    return { sheetName: 'CSV', rows: parseCsvText(text) };
  }
  const sheets = await readXlsxFile(file);
  if (!sheets || sheets.length === 0) {
    throw new Error('El archivo Excel no contiene hojas legibles.');
  }
  const first = sheets[0];
  const rows = (first.data || []).map(row => row.map(cellToString));
  return { sheetName: first.sheet || 'Sheet 1', rows };
}

export function analyzeRgMatrix(
  fileName: string,
  sheetName: string,
  matrix: string[][],
  catalogs: ImportCatalogs
): ImportAnalysisResult {
  if (!matrix || matrix.length < 2) {
    throw new Error('El archivo no contiene encabezados o filas de datos.');
  }

  const headerRow = matrix[0];
  const detectedColumns = headerRow.map((rawHeader, index) => ({
    index,
    rawHeader: String(rawHeader ?? '').trim(),
    field: mapHeaderToField(rawHeader),
  }));

  const fieldIndex = new Map<ImportFieldKey, number>();
  for (const col of detectedColumns) {
    if (col.field && !fieldIndex.has(col.field)) {
      fieldIndex.set(col.field, col.index);
    }
  }

  if (!fieldIndex.has('clave_elector')) {
    throw new Error(
      'No se encontró la columna obligatoria "CLAVE" / "clave_elector" en el archivo.'
    );
  }

  // Índices rápidos de catálogos
  const munByName = new Map<string, string>();
  for (const m of catalogs.municipios) {
    munByName.set(normalizeMunicipioName(m.municipio), String(m.id));
  }

  const dfByNum = new Map<number, string>();
  for (const d of catalogs.distritosFederales) {
    dfByNum.set(Number(d.df), String(d.id));
  }

  const dlByNum = new Map<number, string>();
  for (const d of catalogs.distritosLocales) {
    dlByNum.set(Number(d.dl), String(d.id));
  }

  const seccionSet = new Set<string>(catalogs.secciones.map(s => String(s.id)));

  const casByMunAndName = new Map<string, Casilla>();
  const casByNameOnly = new Map<string, Casilla[]>();
  for (const c of catalogs.casillas) {
    const nameNorm = normalizeText(c.casilla).replace(/\s+/g, ' ');
    casByMunAndName.set(`${String(c.municipio)}|${nameNorm}`, c);
    const list = casByNameOnly.get(nameNorm) || [];
    list.push(c);
    casByNameOnly.set(nameNorm, list);
  }

  const existingRgByClave = new Map<string, RepresentanteGeneral>();
  for (const rg of catalogs.representantesGenerales) {
    const clave = normalizeText(rg.clave_elector);
    if (clave) existingRgByClave.set(clave, rg);
  }

  const existingRutaByName = new Map<string, Ruta>();
  for (const r of catalogs.rutas) {
    const name = normalizeText(r.nombre_ruta);
    if (name) existingRutaByName.set(name, r);
  }

  const getVal = (row: string[], key: ImportFieldKey): string => {
    const idx = fieldIndex.get(key);
    if (idx === undefined) return '';
    return String(row[idx] ?? '').trim();
  };

  const seenClaves = new Set<string>();
  let duplicadosEnArchivo = 0;

  const rows: ImportRowPreview[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    if (!rawRow || rawRow.every(c => String(c ?? '').trim() === '')) continue;

    const warnings: string[] = [];
    const errors: string[] = [];

    const clave = getVal(rawRow, 'clave_elector').toUpperCase().replace(/\s+/g, '');
    const curp = getVal(rawRow, 'curp').toUpperCase().replace(/\s+/g, '');
    const nombre = getVal(rawRow, 'nombre').toUpperCase();
    const apellido_paterno = getVal(rawRow, 'apellido_paterno').toUpperCase();
    const apellido_materno = getVal(rawRow, 'apellido_materno').toUpperCase();
    const telefono = getVal(rawRow, 'telefono').replace(/\D/g, '');
    const correo_electronico = getVal(rawRow, 'correo_electronico');
    const ruta = getVal(rawRow, 'ruta').toUpperCase();
    const municipio_nombre = getVal(rawRow, 'municipio').toUpperCase();
    const dfRaw = getVal(rawRow, 'df');
    const dlRaw = getVal(rawRow, 'dl');
    const casillasRawStr = getVal(rawRow, 'casillas');
    const capturado_por = getVal(rawRow, 'capturista').toUpperCase();
    const fecha_captura = getVal(rawRow, 'fecha_captura');
    const banco = getVal(rawRow, 'banco').toUpperCase();
    const clabe = getVal(rawRow, 'clabe').replace(/\D/g, '');
    const numero_credencial = getVal(rawRow, 'numero_credencial').toUpperCase();
    const cic = getVal(rawRow, 'cic').toUpperCase();
    const seccionRaw = getVal(rawRow, 'seccion_id');
    const calle = getVal(rawRow, 'calle').toUpperCase();
    const num_ext = getVal(rawRow, 'num_ext').toUpperCase();
    const num_int = getVal(rawRow, 'num_int').toUpperCase();
    const colonia = getVal(rawRow, 'colonia').toUpperCase();
    const codigo_postal = getVal(rawRow, 'codigo_postal').toUpperCase();

    // Validaciones críticas
    if (!clave) {
      errors.push('Clave de elector vacía.');
    } else if (clave.length !== 18) {
      errors.push(`Clave de elector inválida (${clave.length} caracteres).`);
    } else if (!CLAVE_ELECTOR_REGEX.test(clave)) {
      warnings.push('Formato no estándar de Clave de Elector.');
    }

    if (clave) {
      if (seenClaves.has(clave)) {
        duplicadosEnArchivo++;
        warnings.push('Clave de elector duplicada dentro del archivo (se aplicará la última fila).');
      } else {
        seenClaves.add(clave);
      }
    }

    if (!nombre) errors.push('Nombre vacío.');
    if (!apellido_paterno) errors.push('Apellido paterno vacío.');

    if (!curp) {
      warnings.push('CURP vacía.');
    } else if (!CURP_REGEX.test(curp)) {
      warnings.push(`Formato de CURP no estándar (${curp.length} caracteres).`);
    }

    if (telefono && telefono.length !== 10) {
      warnings.push(`Teléfono con ${telefono.length} dígitos.`);
    }

    if (clabe && clabe.length !== 18) {
      warnings.push(`CLABE bancaria con ${clabe.length} dígitos (esperados 18).`);
    }

    // Municipio
    const munId = municipio_nombre ? munByName.get(normalizeMunicipioName(municipio_nombre)) || '' : '';
    if (municipio_nombre && !munId) {
      warnings.push(`Municipio "${municipio_nombre}" no encontrado en catálogo.`);
    } else if (
      municipio_nombre &&
      normalizeText(municipio_nombre) === 'PLAYAS DE ROSARITO' &&
      munId
    ) {
      // alias válido aplicado silenciosamente
    }

    // Ruta -> DF/DL fallback
    const rutaMatch = ruta.match(RUTA_PREFIX_REGEX);
    const rutaDfNum = rutaMatch ? parseInt(rutaMatch[1], 10) : null;
    const rutaDlNum = rutaMatch ? parseInt(rutaMatch[2], 10) : null;

    let dfNum: number | null = dfRaw ? parseInt(dfRaw, 10) : null;
    if (!dfNum || isNaN(dfNum)) {
      if (rutaDfNum && !isNaN(rutaDfNum)) {
        dfNum = rutaDfNum;
        warnings.push(`DF ${dfNum} inferido de la ruta.`);
      } else {
        dfNum = null;
        warnings.push('DF vacío y no pudo inferirse de la ruta.');
      }
    }
    const dfId = dfNum !== null ? dfByNum.get(dfNum) || '' : '';
    if (dfNum !== null && !dfId) {
      warnings.push(`DF ${dfNum} no encontrado en catálogo.`);
    }

    // DL (puede traer valores múltiples como "14,13")
    const dlParts = dlRaw
      .split(',')
      .map(s => parseInt(s.trim(), 10))
      .filter(n => !isNaN(n) && n > 0);
    let dlNum: number | null = null;
    if (dlParts.length === 1) {
      dlNum = dlParts[0];
    } else if (dlParts.length > 1) {
      if (rutaDlNum && dlParts.includes(rutaDlNum)) {
        dlNum = rutaDlNum;
      } else {
        dlNum = dlParts[0];
      }
      warnings.push(`Múltiples DL (${dlParts.join(', ')}). Principal asignado: DL ${dlNum}.`);
    } else if (rutaDlNum) {
      dlNum = rutaDlNum;
      warnings.push(`DL ${dlNum} inferido de la ruta.`);
    }
    if (rutaDlNum && dlParts.length > 0 && !dlParts.includes(rutaDlNum)) {
      warnings.push(`DL en columna (${dlParts.join(',')}) difiere de la ruta (${rutaDlNum}).`);
    }
    const dlId = dlNum !== null ? dlByNum.get(dlNum) || '' : '';
    if (dlNum !== null && !dlId) {
      warnings.push(`DL ${dlNum} no encontrado en catálogo.`);
    }

    // Casillas
    const casillas_raw = casillasRawStr
      ? casillasRawStr
          .split(',')
          .map(s => normalizeText(s).replace(/\s+/g, ' '))
          .filter(Boolean)
      : [];
    const casillas_ids: number[] = [];
    const casillas_faltantes: string[] = [];
    const casillas_fallback: string[] = [];
    let firstSeccion = 0;

    for (const token of casillas_raw) {
      const exact = munId ? casByMunAndName.get(`${munId}|${token}`) : undefined;
      if (exact) {
        casillas_ids.push(Number(exact.casilla_id));
        if (!firstSeccion) {
          const secNum = parseInt(token.split(' ')[0], 10);
          if (!isNaN(secNum) && seccionSet.has(String(secNum))) firstSeccion = secNum;
        }
      } else {
        const matches = casByNameOnly.get(token) || [];
        if (matches.length === 1) {
          casillas_ids.push(Number(matches[0].casilla_id));
          casillas_fallback.push(token);
          if (!firstSeccion) {
            const secNum = parseInt(token.split(' ')[0], 10);
            if (!isNaN(secNum) && seccionSet.has(String(secNum))) firstSeccion = secNum;
          }
        } else {
          casillas_faltantes.push(token);
        }
      }
    }

    if (casillas_fallback.length > 0) {
      warnings.push(`Casilla(s) cruzadas sin coincidencia exacta de municipio: ${casillas_fallback.join(', ')}.`);
    }
    if (casillas_faltantes.length > 0) {
      warnings.push(`${casillas_faltantes.length} casilla(s) no existen en el catálogo CASILLAS.`);
    }
    if (!firstSeccion && seccionRaw) {
      const secFromCol = parseInt(seccionRaw, 10);
      if (!isNaN(secFromCol) && secFromCol > 0) firstSeccion = secFromCol;
    }
    if (!firstSeccion && casillas_raw.length > 0) {
      const secCandidate = parseInt(casillas_raw[0].split(' ')[0], 10);
      if (!isNaN(secCandidate)) {
        warnings.push(`Sección ${secCandidate} no existe en el catálogo SECCIONES.`);
      }
    }

    const existingRg = clave ? existingRgByClave.get(clave) : undefined;
    const existingRuta = ruta ? existingRutaByName.get(ruta) : undefined;

    // Comparación campo por campo contra el RG existente (solo cuenta datos nuevos o modificados)
    const changedFields: FieldChange[] = [];
    if (existingRg) {
      const comparePairs: [string, string, unknown, string][] = [
        ['nombre', 'Nombre', existingRg.nombre, nombre],
        ['apellido_paterno', 'A. Paterno', existingRg.apellido_paterno, apellido_paterno],
        ['apellido_materno', 'A. Materno', existingRg.apellido_materno, apellido_materno],
        ['curp', 'CURP', existingRg.curp, curp],
        ['telefono', 'Teléfono', existingRg.telefono, telefono],
        ['correo_electronico', 'Correo', existingRg.correo_electronico, correo_electronico],
        ['municipio_id', 'Municipio', existingRg.municipio_id, munId],
        ['df_id', 'DF', existingRg.df_id, dfId],
        ['dl_id', 'DL', existingRg.dl_id, dlId],
        ['dl_ids', 'DLs', existingRg.dl_ids, dlParts.join(',')],
        ['seccion_id', 'Sección', existingRg.seccion_id, firstSeccion ? String(firstSeccion) : ''],
        ['ruta', 'Ruta', existingRg.ruta, ruta],
        ['capturado_por', 'Capturista', existingRg.capturado_por, capturado_por],
        ['fecha_captura', 'Fecha captura', existingRg.fecha_captura, fecha_captura],
        ['banco', 'Banco', existingRg.banco, banco],
        ['clabe', 'CLABE', existingRg.clabe, clabe],
        ['numero_credencial', 'No. Credencial', existingRg.numero_credencial, numero_credencial],
        ['cic', 'CIC', existingRg.cic, cic],
        ['calle', 'Calle', existingRg.calle, calle],
        ['num_ext', 'Núm. Ext', existingRg.num_ext, num_ext],
        ['num_int', 'Núm. Int', existingRg.num_int, num_int],
        ['colonia', 'Colonia', existingRg.colonia, colonia],
        ['codigo_postal', 'C.P.', existingRg.codigo_postal ?? existingRg.cp, codigo_postal],
      ];
      for (const [field, label, oldRaw, newRaw] of comparePairs) {
        const nextVal = String(newRaw ?? '').trim();
        if (!nextVal) continue; // Nunca marcar vacío como cambio (se conserva el dato previo)
        const prevVal = String(oldRaw ?? '').trim();
        if (nextVal.toUpperCase() !== prevVal.toUpperCase()) {
          changedFields.push({ field, label, oldValue: prevVal, newValue: nextVal });
        }
      }
    }

    // Comparación campo por campo contra la RUTA existente
    let rutaStatus: 'nueva' | 'actualizar' | 'sin_cambios' | 'ninguna' = 'ninguna';
    const rutaChangedFields: FieldChange[] = [];
    if (ruta) {
      if (!existingRuta) {
        rutaStatus = 'nueva';
      } else {
        const exAny = existingRuta as any;
        const nextCasStr = JSON.stringify(casillas_ids);
        const rawOldCas = exAny.casillas_asignada ?? exAny.casillas_asignadas ?? '[]';
        const oldCasStr = typeof rawOldCas === 'string' ? rawOldCas.trim() : JSON.stringify(rawOldCas);
        let oldCasNorm = oldCasStr;
        try {
          const parsed = JSON.parse(oldCasStr);
          if (Array.isArray(parsed)) oldCasNorm = JSON.stringify(parsed.map(Number));
        } catch {
          // conservar string crudo
        }
        const rutaPairs: [string, string, string, string][] = [
          ['municipio_id', 'Municipio', String(exAny.municipio_id ?? '').trim(), munId],
          ['df_id', 'DF', String(exAny.df_id ?? '').trim(), dfId],
          ['dl_id', 'DL', String(exAny.dl_id ?? '').trim(), dlId],
          ['casillas_asignada', 'Casillas', oldCasNorm, nextCasStr],
        ];
        if (existingRg) {
          rutaPairs.push([
            'representante_general_id',
            'RG',
            String(exAny.representante_general_id ?? '').trim(),
            String(existingRg.id),
          ]);
        }
        for (const [field, label, prevVal, nextVal] of rutaPairs) {
          if (!nextVal) continue;
          if (prevVal !== nextVal) {
            rutaChangedFields.push({ field, label, oldValue: prevVal, newValue: nextVal });
          }
        }
        rutaStatus = rutaChangedFields.length > 0 ? 'actualizar' : 'sin_cambios';
      }
    }

    const status: ImportRowStatus =
      errors.length > 0
        ? 'error'
        : !existingRg
          ? 'nuevo'
          : changedFields.length > 0
            ? 'actualizar'
            : 'sin_cambios';

    rows.push({
      rowNumber: i + 1,
      status,
      existingRgId: existingRg ? Number(existingRg.id) : null,
      existingRutaId: existingRuta ? Number(existingRuta.id) : null,
      changedFields,
      rutaStatus,
      rutaChangedFields,
      clave_elector: clave,
      curp,
      nombre,
      apellido_paterno,
      apellido_materno,
      telefono,
      correo_electronico,
      municipio_nombre,
      municipio_id: munId,
      df_num: dfNum,
      df_id: dfId,
      dl_num: dlNum,
      dl_id: dlId,
      dl_ids: dlParts.join(','),
      seccion_id: firstSeccion,
      ruta,
      casillas_raw,
      casillas_ids,
      casillas_faltantes,
      casillas_fallback,
      capturado_por,
      fecha_captura,
      banco,
      clabe,
      numero_credencial,
      cic,
      calle,
      num_ext,
      num_int,
      colonia,
      codigo_postal,
      warnings,
      errors,
    });
  }

  const summary = {
    nuevos: rows.filter(r => r.status === 'nuevo').length,
    actualizar: rows.filter(r => r.status === 'actualizar').length,
    sinCambios: rows.filter(r => r.status === 'sin_cambios').length,
    errores: rows.filter(r => r.status === 'error').length,
    conAdvertencias: rows.filter(r => r.warnings.length > 0).length,
    casillasTotales: rows.reduce((acc, r) => acc + r.casillas_raw.length, 0),
    casillasCoincidentes: rows.reduce((acc, r) => acc + r.casillas_ids.length, 0),
    casillasFallback: rows.reduce((acc, r) => acc + r.casillas_fallback.length, 0),
    casillasFaltantes: rows.reduce((acc, r) => acc + r.casillas_faltantes.length, 0),
    duplicadosEnArchivo,
  };

  return {
    fileName,
    sheetName,
    totalRows: rows.length,
    detectedColumns,
    rows,
    summary,
  };
}

export function downloadIncidenciasCsv(analysis: ImportAnalysisResult): void {
  const escapeCsv = (val: unknown) => {
    const s = String(val ?? '');
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const headers = [
    'Fila',
    'Estado',
    'Clave de Elector',
    'Nombre Completo',
    'Municipio',
    'Ruta',
    'DF',
    'DL',
    'Casillas Faltantes en Catálogo',
    'Casillas Cruce Alterno',
    'Errores',
    'Advertencias',
  ];

  const lines = [
    headers.map(escapeCsv).join(','),
    ...analysis.rows
      .filter(
        r =>
          r.errors.length > 0 ||
          r.warnings.length > 0 ||
          r.casillas_faltantes.length > 0 ||
          r.casillas_fallback.length > 0
      )
      .map(r =>
        [
          r.rowNumber,
          r.status.toUpperCase(),
          r.clave_elector,
          `${r.nombre} ${r.apellido_paterno} ${r.apellido_materno}`.trim(),
          r.municipio_nombre,
          r.ruta,
          r.df_num ?? '',
          r.dl_ids || r.dl_num || '',
          r.casillas_faltantes.join('; '),
          r.casillas_fallback.join('; '),
          r.errors.join(' | '),
          r.warnings.join(' | '),
        ]
          .map(escapeCsv)
          .join(',')
      ),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const base = analysis.fileName.replace(/\.[^.]+$/, '');
  link.download = `incidencias_${base}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
