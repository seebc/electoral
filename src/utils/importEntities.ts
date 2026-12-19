import type {
  Casilla,
  RepresentanteCasilla,
  RepresentanteGeneral,
  Ruta,
} from '../types';
import {
  normalizeHeader,
  normalizeText,
  type FieldChange,
  type ImportCatalogs,
  type ImportRowStatus,
} from './importRg';

export type ImportEntityType = 'rutas' | 'rc' | 'casillas';

export interface EntityRowPreview {
  rowNumber: number;
  status: ImportRowStatus;
  matchKey: string;
  title: string;
  subtitle: string;
  municipioLabel: string;
  distritosLabel: string;
  extraLabel: string;
  changedFields: FieldChange[];
  warnings: string[];
  errors: string[];
  payload: Record<string, any>;
}

export interface EntityImportAnalysis {
  entity: ImportEntityType;
  fileName: string;
  sheetName: string;
  totalRows: number;
  detectedColumns: { index: number; rawHeader: string; field: string | null }[];
  rows: EntityRowPreview[];
  summary: {
    nuevos: number;
    actualizar: number;
    sinCambios: number;
    errores: number;
    conAdvertencias: number;
  };
}

export interface EntityImportCatalogs extends ImportCatalogs {
  representantesCasilla: RepresentanteCasilla[];
}

const MUNICIPALITY_ALIASES: Record<string, string> = {
  'PLAYAS DE ROSARITO': 'ROSARITO',
  'SAN QUINTÍN': 'SAN QUINTIN',
};

function normalizeMun(name: string): string {
  const n = normalizeText(name).replace(/\s+/g, ' ');
  return MUNICIPALITY_ALIASES[n] ?? n;
}

function buildLookupMaps(catalogs: EntityImportCatalogs) {
  const munByName = new Map<string, string>();
  const munNameById = new Map<string, string>();
  for (const m of catalogs.municipios) {
    munByName.set(normalizeMun(m.municipio), String(m.id));
    munNameById.set(String(m.id), m.municipio);
  }

  const dfByNum = new Map<number, string>();
  const dfNumById = new Map<string, number>();
  for (const d of catalogs.distritosFederales) {
    dfByNum.set(Number(d.df), String(d.id));
    dfNumById.set(String(d.id), Number(d.df));
  }

  const dlByNum = new Map<number, string>();
  const dlNumById = new Map<string, number>();
  for (const d of catalogs.distritosLocales) {
    dlByNum.set(Number(d.dl), String(d.id));
    dlNumById.set(String(d.id), Number(d.dl));
  }

  const seccionSet = new Set<string>(catalogs.secciones.map(s => String(s.id)));

  const casByMunAndName = new Map<string, Casilla>();
  const casByNameOnly = new Map<string, Casilla[]>();
  const casById = new Map<string, Casilla>();
  for (const c of catalogs.casillas) {
    const nameNorm = normalizeText(c.casilla).replace(/\s+/g, ' ');
    casByMunAndName.set(`${String(c.municipio)}|${nameNorm}`, c);
    const list = casByNameOnly.get(nameNorm) || [];
    list.push(c);
    casByNameOnly.set(nameNorm, list);
    casById.set(String(c.casilla_id), c);
  }

  return {
    munByName,
    munNameById,
    dfByNum,
    dfNumById,
    dlByNum,
    dlNumById,
    seccionSet,
    casByMunAndName,
    casByNameOnly,
    casById,
  };
}

function resolveMunicipio(
  raw: string,
  munByName: Map<string, string>,
  munNameById: Map<string, string>
): { id: string; name: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { id: '', name: '' };
  if (/^\d+$/.test(trimmed) && munNameById.has(trimmed)) {
    return { id: trimmed, name: munNameById.get(trimmed) || trimmed };
  }
  const id = munByName.get(normalizeMun(trimmed)) || '';
  return { id, name: id ? munNameById.get(id) || trimmed.toUpperCase() : trimmed.toUpperCase() };
}

function collectDiffs(
  pairs: [string, string, unknown, unknown][]
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [field, label, oldRaw, newRaw] of pairs) {
    const nextVal = String(newRaw ?? '').trim();
    if (!nextVal) continue;
    const prevVal = String(oldRaw ?? '').trim();
    if (nextVal.toUpperCase() !== prevVal.toUpperCase()) {
      changes.push({ field, label, oldValue: prevVal, newValue: nextVal });
    }
  }
  return changes;
}

// ---------------- RUTAS ----------------
const RUTA_HEADERS: Record<string, string> = {
  ruta: 'nombre_ruta',
  nombreruta: 'nombre_ruta',
  municipio: 'municipio',
  municipioid: 'municipio',
  df: 'df',
  dfid: 'df',
  distritofederal: 'df',
  distritosfederales: 'df',
  dl: 'dl',
  dlid: 'dl',
  distritolocal: 'dl',
  distritoslocales: 'dl',
  casillas: 'casillas',
  casillasasignada: 'casillas',
  casillasasignadas: 'casillas',
  rg: 'rg',
  clave: 'rg_clave',
  clavedeelector: 'rg_clave',
  claveelector: 'rg_clave',
  representantegeneral: 'rg',
  representantegeneralid: 'rg',
};

function analyzeRutasMatrix(
  fileName: string,
  sheetName: string,
  matrix: string[][],
  catalogs: EntityImportCatalogs
): EntityImportAnalysis {
  const maps = buildLookupMaps(catalogs);
  const headerRow = matrix[0] || [];
  const detectedColumns = headerRow.map((rawHeader, index) => ({
    index,
    rawHeader: String(rawHeader ?? '').trim(),
    field: RUTA_HEADERS[normalizeHeader(rawHeader)] ?? null,
  }));

  const fieldIdx = new Map<string, number>();
  for (const c of detectedColumns) {
    if (c.field && !fieldIdx.has(c.field)) fieldIdx.set(c.field, c.index);
  }
  if (!fieldIdx.has('nombre_ruta')) {
    throw new Error('No se encontró la columna obligatoria "RUTA" / "nombre_ruta".');
  }

  const rutaByName = new Map<string, Ruta>();
  for (const r of catalogs.rutas) {
    const k = normalizeText(r.nombre_ruta);
    if (k) rutaByName.set(k, r);
  }

  const rgByClave = new Map<string, RepresentanteGeneral>();
  const rgById = new Map<string, RepresentanteGeneral>();
  const rgByName = new Map<string, RepresentanteGeneral>();
  const rgByRuta = new Map<string, RepresentanteGeneral>();
  for (const rg of catalogs.representantesGenerales) {
    if (rg.clave_elector) rgByClave.set(normalizeText(rg.clave_elector), rg);
    rgById.set(String(rg.id), rg);
    const full = normalizeText(`${rg.nombre} ${rg.apellido_paterno} ${rg.apellido_materno || ''}`).replace(/\s+/g, ' ');
    if (full) rgByName.set(full, rg);
    const rName = normalizeText((rg as any).ruta || '');
    if (rName) rgByRuta.set(rName, rg);
  }

  const get = (row: string[], k: string) => {
    const i = fieldIdx.get(k);
    return i === undefined ? '' : String(row[i] ?? '').trim();
  };

  const rows: EntityRowPreview[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const raw = matrix[i];
    if (!raw || raw.every(c => !String(c ?? '').trim())) continue;

    const warnings: string[] = [];
    const errors: string[] = [];
    const nombre_ruta = get(raw, 'nombre_ruta').toUpperCase();
    if (!nombre_ruta) errors.push('Nombre de ruta vacío.');

    const mun = resolveMunicipio(get(raw, 'municipio'), maps.munByName, maps.munNameById);
    if (get(raw, 'municipio') && !mun.id) {
      warnings.push(`Municipio "${get(raw, 'municipio')}" no encontrado.`);
    }

    const rMatch = nombre_ruta.match(/^[A-Z]+-(\d{2})-(\d{2})/);
    const dfRaw = get(raw, 'df');
    const dlRaw = get(raw, 'dl');
    const dfNum = dfRaw ? parseInt(dfRaw, 10) : rMatch ? parseInt(rMatch[1], 10) : NaN;
    const dlParts = dlRaw.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n) && n > 0);
    const dlNum = dlParts.length > 0 ? (rMatch && dlParts.includes(parseInt(rMatch[2], 10)) ? parseInt(rMatch[2], 10) : dlParts[0]) : rMatch ? parseInt(rMatch[2], 10) : NaN;
    const dfId = !isNaN(dfNum) ? maps.dfByNum.get(dfNum) || '' : '';
    const dlId = !isNaN(dlNum) ? maps.dlByNum.get(dlNum) || '' : '';

    // RG
    let rgId = '';
    let rgLabel = '';
    const rgClaveVal = normalizeText(get(raw, 'rg_clave'));
    const rgVal = get(raw, 'rg');
    if (rgClaveVal && rgByClave.has(rgClaveVal)) {
      const rg = rgByClave.get(rgClaveVal)!;
      rgId = String(rg.id);
      rgLabel = `${rg.nombre} ${rg.apellido_paterno}`;
    } else if (rgVal) {
      if (/^\d+$/.test(rgVal) && rgById.has(rgVal)) {
        const rg = rgById.get(rgVal)!;
        rgId = String(rg.id);
        rgLabel = `${rg.nombre} ${rg.apellido_paterno}`;
      } else {
        const byN = rgByName.get(normalizeText(rgVal).replace(/\s+/g, ' '));
        if (byN) {
          rgId = String(byN.id);
          rgLabel = `${byN.nombre} ${byN.apellido_paterno}`;
        } else {
          warnings.push(`RG "${rgVal}" no encontrado.`);
        }
      }
    } else if (nombre_ruta && rgByRuta.has(nombre_ruta)) {
      const rg = rgByRuta.get(nombre_ruta)!;
      rgId = String(rg.id);
      rgLabel = `${rg.nombre} ${rg.apellido_paterno}`;
    }

    // Casillas
    const casStr = get(raw, 'casillas');
    const casIds: number[] = [];
    const casMissing: string[] = [];
    if (casStr) {
      let parsedArr: string[] = [];
      if (casStr.startsWith('[')) {
        try {
          const j = JSON.parse(casStr);
          if (Array.isArray(j)) parsedArr = j.map(String);
        } catch {
          parsedArr = casStr.split(',');
        }
      } else {
        parsedArr = casStr.split(',');
      }
      for (const tokRaw of parsedArr) {
        const tok = normalizeText(tokRaw).replace(/\s+/g, ' ');
        if (!tok) continue;
        if (/^\d+$/.test(tok) && maps.casById.has(tok)) {
          casIds.push(Number(tok));
          continue;
        }
        const exact = mun.id ? maps.casByMunAndName.get(`${mun.id}|${tok}`) : undefined;
        if (exact) {
          casIds.push(Number(exact.casilla_id));
        } else {
          const list = maps.casByNameOnly.get(tok) || [];
          if (list.length === 1) casIds.push(Number(list[0].casilla_id));
          else casMissing.push(tok);
        }
      }
    }
    if (casMissing.length > 0) {
      warnings.push(`${casMissing.length} casilla(s) no encontradas: ${casMissing.slice(0, 3).join(', ')}`);
    }

    const existing = nombre_ruta ? rutaByName.get(nombre_ruta) : undefined;
    const casJson = casStr ? JSON.stringify(casIds) : '';
    const exAny = existing as any;
    let oldCasNorm = '';
    if (existing) {
      const rawOld = exAny.casillas_asignada ?? exAny.casillas_asignadas ?? '[]';
      if (Array.isArray(rawOld)) oldCasNorm = JSON.stringify(rawOld.map(Number));
      else {
        try {
          const p = JSON.parse(String(rawOld));
          oldCasNorm = Array.isArray(p) ? JSON.stringify(p.map(Number)) : String(rawOld);
        } catch {
          oldCasNorm = String(rawOld);
        }
      }
    }

    const changedFields = existing
      ? collectDiffs([
          ['municipio_id', 'Municipio', exAny.municipio_id, mun.id],
          ['df_id', 'DF', exAny.df_id, dfId],
          ['dl_id', 'DL', exAny.dl_id, dlId],
          ['representante_general_id', 'RG', exAny.representante_general_id, rgId],
          ['casillas_asignada', 'Casillas', oldCasNorm, casJson],
        ])
      : [];

    const status: ImportRowStatus =
      errors.length > 0 ? 'error' : !existing ? 'nuevo' : changedFields.length > 0 ? 'actualizar' : 'sin_cambios';

    rows.push({
      rowNumber: i + 1,
      status,
      matchKey: nombre_ruta,
      title: nombre_ruta || 'SIN RUTA',
      subtitle: rgLabel ? `RG: ${rgLabel}` : 'Sin RG asignado',
      municipioLabel: mun.name || 'N/A',
      distritosLabel: `DF ${!isNaN(dfNum) ? dfNum : '?'} · DL ${!isNaN(dlNum) ? dlNum : '?'}`,
      extraLabel: casStr ? `${casIds.length} casilla(s)` : 'Sin casillas',
      changedFields,
      warnings,
      errors,
      payload: {
        nombre_ruta,
        municipio_id: mun.id,
        df_id: dfId,
        dl_id: dlId,
        representante_general_id: rgId,
        ...(casStr ? { casillas_asignada: casJson, casillas_asignadas: casJson } : {}),
        capturista_id: 1,
      },
    });
  }

  return buildSummary('rutas', fileName, sheetName, detectedColumns, rows);
}

// ---------------- REP. CASILLAS (RC) ----------------
const RC_HEADERS: Record<string, string> = {
  clave: 'clave_elector',
  clavedeelector: 'clave_elector',
  claveelector: 'clave_elector',
  nombre: 'nombre',
  nombres: 'nombre',
  paterno: 'apellido_paterno',
  apellidopaterno: 'apellido_paterno',
  materno: 'apellido_materno',
  apellidomaterno: 'apellido_materno',
  municipio: 'municipio',
  municipioid: 'municipio',
  casilla: 'casilla',
  casillaid: 'casilla',
  tipo: 'tipo_nombramiento',
  tiponombramiento: 'tipo_nombramiento',
  tiporegistro: 'tipo_nombramiento',
  cargo: 'tipo_nombramiento',
  df: 'df',
  dfid: 'df',
  distritofederal: 'df',
  distritosfederales: 'df',
  dl: 'dl',
  dlid: 'dl',
  distritolocal: 'dl',
  distritoslocales: 'dl',
  seccion: 'seccion_id',
  seccionid: 'seccion_id',
  celular: 'telefono',
  telefono: 'telefono',
  correo: 'correo_electronico',
  correoelectronico: 'correo_electronico',
  email: 'correo_electronico',
  numerocredencial: 'numero_credencial',
  nocredencial: 'numero_credencial',
  cic: 'cic',
  calle: 'calle',
  numext: 'num_ext',
  numint: 'num_int',
  colonia: 'colonia',
  cp: 'codigo_postal',
  codigopostal: 'codigo_postal',
  ruta: 'ruta',
  nombreruta: 'ruta',
  numeroderuta: 'numero_ruta',
  numeroruta: 'numero_ruta',
  numruta: 'numero_ruta',
  capturista: 'capturado_por',
  capturadopor: 'capturado_por',
  fechacaptura: 'fecha_captura',
  banco: 'banco',
  clabe: 'clabe',
  curp: 'curp',
  estado: 'estado',
};

function normalizeNombramiento(raw: string): string {
  const u = normalizeText(raw).replace(/\s+/g, ' ');
  if (u === 'RCP1' || u === 'PROPIETARIO 1' || u === 'P1') return 'Propietario 1';
  if (u === 'RCP2' || u === 'PROPIETARIO 2' || u === 'P2') return 'Propietario 2';
  if (u === 'RCS1' || u === 'SUPLENTE 1' || u === 'S1') return 'Suplente 1';
  if (u === 'RCS2' || u === 'SUPLENTE 2' || u === 'S2') return 'Suplente 2';
  if (u === 'SUPLENTE' || u === 'S') return 'Suplente';
  return 'Propietario';
}

function analyzeRcMatrix(
  fileName: string,
  sheetName: string,
  matrix: string[][],
  catalogs: EntityImportCatalogs
): EntityImportAnalysis {
  const maps = buildLookupMaps(catalogs);
  const headerRow = matrix[0] || [];
  const detectedColumns = headerRow.map((rawHeader, index) => ({
    index,
    rawHeader: String(rawHeader ?? '').trim(),
    field: RC_HEADERS[normalizeHeader(rawHeader)] ?? null,
  }));

  const fieldIdx = new Map<string, number>();
  for (const c of detectedColumns) {
    if (c.field && !fieldIdx.has(c.field)) fieldIdx.set(c.field, c.index);
  }
  if (!fieldIdx.has('clave_elector')) {
    throw new Error('No se encontró la columna obligatoria "CLAVE" / "clave_elector".');
  }

  const rcByClave = new Map<string, RepresentanteCasilla>();
  for (const rc of catalogs.representantesCasilla) {
    if (rc.clave_elector) rcByClave.set(normalizeText(rc.clave_elector), rc);
  }

  const get = (row: string[], k: string) => {
    const i = fieldIdx.get(k);
    return i === undefined ? '' : String(row[i] ?? '').trim();
  };

  const rows: EntityRowPreview[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const raw = matrix[i];
    if (!raw || raw.every(c => !String(c ?? '').trim())) continue;

    const warnings: string[] = [];
    const errors: string[] = [];
    const clave_elector = get(raw, 'clave_elector').toUpperCase().replace(/\s+/g, '');
    const nombre = get(raw, 'nombre').toUpperCase();
    const apellido_paterno = get(raw, 'apellido_paterno').toUpperCase();
    const apellido_materno = get(raw, 'apellido_materno').toUpperCase();

    if (!clave_elector) errors.push('Clave de elector vacía.');
    else if (clave_elector.length !== 18) errors.push(`Clave inválida (${clave_elector.length} chars).`);
    if (!nombre) errors.push('Nombre vacío.');
    if (!apellido_paterno) errors.push('Apellido paterno vacío.');

    const mun = resolveMunicipio(get(raw, 'municipio'), maps.munByName, maps.munNameById);
    const seccionRaw = get(raw, 'seccion_id');
    const casRawInput = normalizeText(get(raw, 'casilla')).replace(/\s+/g, ' ');
    // Si la columna CASILLA viene solo como tipo ("B", "C1", "C2", etc.) y existe SECCION, combinarlas ("55 B", "88 C1")
    const casLookupName =
      casRawInput && seccionRaw && !/^\d/.test(casRawInput)
        ? `${seccionRaw.trim()} ${casRawInput}`
        : casRawInput;

    let matchedCas: Casilla | undefined;
    if (casLookupName) {
      if (/^\d+$/.test(casLookupName) && maps.casById.has(casLookupName)) {
        matchedCas = maps.casById.get(casLookupName);
      } else {
        matchedCas = mun.id ? maps.casByMunAndName.get(`${mun.id}|${casLookupName}`) : undefined;
        if (!matchedCas) {
          const list = maps.casByNameOnly.get(casLookupName) || [];
          if (list.length === 1) matchedCas = list[0];
        }
      }
      if (!matchedCas) warnings.push(`Casilla "${casLookupName}" no encontrada en catálogo.`);
    }

    const dfNum = get(raw, 'df') ? parseInt(get(raw, 'df'), 10) : matchedCas ? Number(matchedCas.df) : NaN;
    const dlNum = get(raw, 'dl') ? parseInt(get(raw, 'dl'), 10) : matchedCas ? Number(matchedCas.dl) : NaN;
    const dfId = !isNaN(dfNum) ? maps.dfByNum.get(dfNum) || '' : '';
    const dlId = !isNaN(dlNum) ? maps.dlByNum.get(dlNum) || '' : '';
    const seccionFromCas = matchedCas ? parseInt(String(matchedCas.casilla).split(' ')[0], 10) : NaN;
    const seccion_id = seccionRaw || (!isNaN(seccionFromCas) ? String(seccionFromCas) : '');
    const tipo_nombramiento = normalizeNombramiento(get(raw, 'tipo_nombramiento'));
    const telefono = get(raw, 'telefono').replace(/\D/g, '');
    const correo_electronico = get(raw, 'correo_electronico');
    const curp = get(raw, 'curp').toUpperCase().replace(/\s+/g, '');
    const ruta = get(raw, 'ruta').toUpperCase();
    const numero_ruta = get(raw, 'numero_ruta').toUpperCase();
    const fecha_captura = get(raw, 'fecha_captura');
    const banco = get(raw, 'banco').toUpperCase();
    const clabe = get(raw, 'clabe').replace(/\D/g, '');

    if (clabe && clabe.length !== 18) {
      warnings.push(`CLABE bancaria con ${clabe.length} dígitos.`);
    }

    const payload: Record<string, any> = {
      clave_elector,
      curp,
      nombre,
      apellido_paterno,
      apellido_materno,
      casilla_id: matchedCas ? String(matchedCas.casilla_id) : '',
      tipo_nombramiento,
      municipio_id: mun.id || (matchedCas ? String(matchedCas.municipio) : ''),
      df_id: dfId,
      dl_id: dlId,
      seccion_id,
      ruta,
      numero_ruta,
      telefono,
      correo_electronico,
      fecha_captura,
      banco,
      clabe,
      numero_credencial: get(raw, 'numero_credencial').toUpperCase(),
      cic: get(raw, 'cic').toUpperCase(),
      calle: get(raw, 'calle').toUpperCase(),
      num_ext: get(raw, 'num_ext').toUpperCase(),
      num_int: get(raw, 'num_int').toUpperCase(),
      colonia: get(raw, 'colonia').toUpperCase(),
      codigo_postal: get(raw, 'codigo_postal').toUpperCase(),
      capturado_por: get(raw, 'capturado_por').toUpperCase(),
      capturista_id: 1,
    };

    const existing = clave_elector ? (rcByClave.get(clave_elector) as any) : undefined;
    const changedFields = existing
      ? collectDiffs([
          ['nombre', 'Nombre', existing.nombre, payload.nombre],
          ['apellido_paterno', 'A. Paterno', existing.apellido_paterno, payload.apellido_paterno],
          ['apellido_materno', 'A. Materno', existing.apellido_materno, payload.apellido_materno],
          ['curp', 'CURP', existing.curp, payload.curp],
          ['casilla_id', 'Casilla', existing.casilla_id, payload.casilla_id],
          ['tipo_nombramiento', 'Cargo/Tipo', existing.tipo_nombramiento, payload.tipo_nombramiento],
          ['municipio_id', 'Municipio', existing.municipio_id, payload.municipio_id],
          ['df_id', 'DF', existing.df_id, payload.df_id],
          ['dl_id', 'DL', existing.dl_id, payload.dl_id],
          ['seccion_id', 'Sección', existing.seccion_id, payload.seccion_id],
          ['ruta', 'Ruta', existing.ruta, payload.ruta],
          ['numero_ruta', 'Núm. Ruta', existing.numero_ruta, payload.numero_ruta],
          ['telefono', 'Teléfono', existing.telefono, payload.telefono],
          ['correo_electronico', 'Correo', existing.correo_electronico, payload.correo_electronico],
          ['banco', 'Banco', existing.banco, payload.banco],
          ['clabe', 'CLABE', existing.clabe, payload.clabe],
          ['fecha_captura', 'Fecha Captura', existing.fecha_captura, payload.fecha_captura],
          ['capturado_por', 'Capturista', existing.capturado_por, payload.capturado_por],
        ])
      : [];

    const status: ImportRowStatus =
      errors.length > 0 ? 'error' : !existing ? 'nuevo' : changedFields.length > 0 ? 'actualizar' : 'sin_cambios';

    rows.push({
      rowNumber: i + 1,
      status,
      matchKey: clave_elector,
      title: `${nombre} ${apellido_paterno} ${apellido_materno}`.trim() || 'SIN NOMBRE',
      subtitle: clave_elector || 'SIN CLAVE',
      municipioLabel: mun.name || (matchedCas ? maps.munNameById.get(String(matchedCas.municipio)) || '' : 'N/A'),
      distritosLabel: `DF ${!isNaN(dfNum) ? dfNum : '?'} · DL ${!isNaN(dlNum) ? dlNum : '?'}`,
      extraLabel: `${matchedCas ? matchedCas.casilla : casLookupName || 'Sin casilla'} · ${tipo_nombramiento}${ruta ? ` · ${ruta}` : ''}`,
      changedFields,
      warnings,
      errors,
      payload,
    });
  }

  return buildSummary('rc', fileName, sheetName, detectedColumns, rows);
}

// ---------------- CASILLAS ----------------
const CASILLA_HEADERS: Record<string, string> = {
  casillaid: 'casilla_id',
  id: 'casilla_id',
  casilla: 'casilla',
  nombre: 'casilla',
  municipio: 'municipio',
  municipioid: 'municipio',
  df: 'df',
  dfid: 'df',
  distritofederal: 'df',
  dl: 'dl',
  dlid: 'dl',
  distritolocal: 'dl',
  ubicacion: 'ubicación',
  domicilio: 'ubicación',
  direccion: 'ubicación',
};

function analyzeCasillasMatrix(
  fileName: string,
  sheetName: string,
  matrix: string[][],
  catalogs: EntityImportCatalogs
): EntityImportAnalysis {
  const maps = buildLookupMaps(catalogs);
  const headerRow = matrix[0] || [];
  const detectedColumns = headerRow.map((rawHeader, index) => ({
    index,
    rawHeader: String(rawHeader ?? '').trim(),
    field: CASILLA_HEADERS[normalizeHeader(rawHeader)] ?? null,
  }));

  const fieldIdx = new Map<string, number>();
  for (const c of detectedColumns) {
    if (c.field && !fieldIdx.has(c.field)) fieldIdx.set(c.field, c.index);
  }
  if (!fieldIdx.has('casilla')) {
    throw new Error('No se encontró la columna obligatoria "casilla".');
  }

  const get = (row: string[], k: string) => {
    const i = fieldIdx.get(k);
    return i === undefined ? '' : String(row[i] ?? '').trim();
  };

  let nextSyntheticId = 1;
  for (const c of catalogs.casillas) {
    const n = Number(c.casilla_id) || 0;
    if (n >= nextSyntheticId) nextSyntheticId = n + 1;
  }

  const rows: EntityRowPreview[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const raw = matrix[i];
    if (!raw || raw.every(c => !String(c ?? '').trim())) continue;

    const warnings: string[] = [];
    const errors: string[] = [];
    const casilla = normalizeText(get(raw, 'casilla')).replace(/\s+/g, ' ');
    if (!casilla) errors.push('Nombre de casilla vacío.');

    const mun = resolveMunicipio(get(raw, 'municipio'), maps.munByName, maps.munNameById);
    if (!mun.id) warnings.push('Municipio no especificado o no encontrado.');

    const dfNum = get(raw, 'df') ? parseInt(get(raw, 'df'), 10) : NaN;
    const dlNum = get(raw, 'dl') ? parseInt(get(raw, 'dl'), 10) : NaN;
    const ubicacion = get(raw, 'ubicación').toUpperCase();
    const explicitId = get(raw, 'casilla_id');

    let existing: Casilla | undefined;
    if (explicitId && maps.casById.has(explicitId)) {
      existing = maps.casById.get(explicitId);
    } else if (mun.id && casilla) {
      existing = maps.casByMunAndName.get(`${mun.id}|${casilla}`);
    } else if (casilla) {
      const list = maps.casByNameOnly.get(casilla) || [];
      if (list.length === 1) existing = list[0];
    }

    const assignedId = existing ? String(existing.casilla_id) : explicitId || String(nextSyntheticId++);
    const changedFields = existing
      ? collectDiffs([
          ['casilla', 'Casilla', existing.casilla, casilla],
          ['municipio', 'Municipio', existing.municipio, mun.id],
          ['df', 'DF', existing.df, !isNaN(dfNum) ? String(dfNum) : ''],
          ['dl', 'DL', existing.dl, !isNaN(dlNum) ? String(dlNum) : ''],
          ['ubicación', 'Ubicación', existing.ubicación, ubicacion],
        ])
      : [];

    const status: ImportRowStatus =
      errors.length > 0 ? 'error' : !existing ? 'nuevo' : changedFields.length > 0 ? 'actualizar' : 'sin_cambios';

    rows.push({
      rowNumber: i + 1,
      status,
      matchKey: assignedId,
      title: casilla || 'SIN CASILLA',
      subtitle: `ID: ${assignedId}`,
      municipioLabel: mun.name || 'N/A',
      distritosLabel: `DF ${!isNaN(dfNum) ? dfNum : '?'} · DL ${!isNaN(dlNum) ? dlNum : '?'}`,
      extraLabel: ubicacion ? ubicacion.slice(0, 50) : 'Sin ubicación',
      changedFields,
      warnings,
      errors,
      payload: {
        casilla_id: assignedId,
        id: assignedId,
        casilla,
        municipio: mun.id,
        df: !isNaN(dfNum) ? String(dfNum) : '',
        dl: !isNaN(dlNum) ? String(dlNum) : '',
        ubicación: ubicacion,
        capturista_id: 1,
      },
    });
  }

  return buildSummary('casillas', fileName, sheetName, detectedColumns, rows);
}

function buildSummary(
  entity: ImportEntityType,
  fileName: string,
  sheetName: string,
  detectedColumns: { index: number; rawHeader: string; field: string | null }[],
  rows: EntityRowPreview[]
): EntityImportAnalysis {
  return {
    entity,
    fileName,
    sheetName,
    totalRows: rows.length,
    detectedColumns,
    rows,
    summary: {
      nuevos: rows.filter(r => r.status === 'nuevo').length,
      actualizar: rows.filter(r => r.status === 'actualizar').length,
      sinCambios: rows.filter(r => r.status === 'sin_cambios').length,
      errores: rows.filter(r => r.status === 'error').length,
      conAdvertencias: rows.filter(r => r.warnings.length > 0).length,
    },
  };
}

export function analyzeEntityMatrix(
  entity: ImportEntityType,
  fileName: string,
  sheetName: string,
  matrix: string[][],
  catalogs: EntityImportCatalogs
): EntityImportAnalysis {
  if (!matrix || matrix.length < 2) {
    throw new Error('El archivo no contiene encabezados o filas de datos.');
  }
  if (entity === 'rutas') return analyzeRutasMatrix(fileName, sheetName, matrix, catalogs);
  if (entity === 'rc') return analyzeRcMatrix(fileName, sheetName, matrix, catalogs);
  return analyzeCasillasMatrix(fileName, sheetName, matrix, catalogs);
}
