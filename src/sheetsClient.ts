import bcrypt from 'bcryptjs';

const SPREADSHEET_ID = import.meta.env.VITE_SPREADSHEET_ID || '';
const API_KEY = import.meta.env.VITE_GOOGLE_SHEETS_API_KEY || '';
const CLIENT_ID = '231708164370-ct7ainjigif34dngi1o23of8uv7di1ig.apps.googleusercontent.com';

const SCOPES = 'https://www.googleapis.com/auth/spreadsheets';

let cachedData: Record<string, any[]> = {};
let oauthToken: string | null = null;
let tokenClient: any = null;
let pendingAuthPromise: Promise<string> | null = null;

export function clearCache(table?: string) {
  if (table) delete cachedData[table];
  else cachedData = {};
}

function getTokenClient(): Promise<string> {
  if (oauthToken) return Promise.resolve(oauthToken);
  if (pendingAuthPromise) return pendingAuthPromise;

  pendingAuthPromise = new Promise((resolve, reject) => {
    if (!tokenClient) {
      tokenClient = (window as any).google?.accounts?.oauth2?.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES,
        callback: (resp: any) => {
          pendingAuthPromise = null;
          if (resp.access_token) {
            oauthToken = resp.access_token;
            resolve(resp.access_token);
          } else {
            reject(new Error('Error al obtener autorización de Google'));
          }
        },
      });
    }
    if (!tokenClient) {
      pendingAuthPromise = null;
      reject(new Error('Google Identity Services no disponible. Recarga la página.'));
      return;
    }
    tokenClient.requestAccessToken({ prompt: '' });
  });

  return pendingAuthPromise;
}

async function apiRequest(method: string, urlPath: string, body?: any): Promise<any> {
  const useToken = method !== 'GET' || !!oauthToken;
  
  // Apuntar al backend relativo
  const url = `/api/sheets/${urlPath}`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  // Incluir el JWT de nuestra app
  const appToken = localStorage.getItem('seebc_token');
  if (appToken) {
    headers['X-App-Authorization'] = appToken;
  }

  // Incluir el token de OAuth de Google para operaciones de escritura
  if (useToken) {
    try {
      const token = await getTokenClient();
      headers['Authorization'] = `Bearer ${token}`;
    } catch (e) {
      throw e;
    }
  }

  try {
    const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (res.ok) return res.json();

    // Si el proxy local /api no está corriendo (404/500/502/503) y hay llaves en .env, usar Google Sheets directo
    if (SPREADSHEET_ID && (useToken || API_KEY) && [404, 500, 502, 503, 504].includes(res.status)) {
      const separator = urlPath.includes('?') ? '&' : '?';
      const directUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/${urlPath}${useToken ? '' : `${separator}key=${API_KEY}`}`;
      const directHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (headers['Authorization']) directHeaders['Authorization'] = headers['Authorization'];
      const directRes = await fetch(directUrl, { method, headers: directHeaders, body: body ? JSON.stringify(body) : undefined });
      if (directRes.ok) return directRes.json();
      const directErr = await directRes.text();
      throw new Error(`Google API error ${directRes.status}: ${directErr}`);
    }

    const errText = await res.text();
    throw new Error(`Backend API error ${res.status}: ${errText}`);
  } catch (err: any) {
    if (SPREADSHEET_ID && (useToken || API_KEY) && err?.name === 'TypeError') {
      const separator = urlPath.includes('?') ? '&' : '?';
      const directUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/${urlPath}${useToken ? '' : `${separator}key=${API_KEY}`}`;
      const directHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (headers['Authorization']) directHeaders['Authorization'] = headers['Authorization'];
      const directRes = await fetch(directUrl, { method, headers: directHeaders, body: body ? JSON.stringify(body) : undefined });
      if (directRes.ok) return directRes.json();
      const directErr = await directRes.text();
      throw new Error(`Google API error ${directRes.status}: ${directErr}`);
    }
    throw err;
  }
}

function colIndexToLetter(index: number): string {
  let result = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

async function ensureSheetColumns(sheetName: string, neededCols: number): Promise<void> {
  const meta = await apiRequest(
    'GET',
    `?fields=sheets.properties(sheetId,title,gridProperties(columnCount,rowCount))`
  );
  const sheet = (meta.sheets || []).find(
    (s: any) => String(s.properties?.title || '').toUpperCase() === sheetName.toUpperCase()
  );
  if (!sheet) return;
  const currentCols = sheet.properties?.gridProperties?.columnCount || 26;
  if (neededCols > currentCols) {
    await apiRequest('POST', ':batchUpdate', {
      requests: [
        {
          appendDimension: {
            sheetId: sheet.properties.sheetId,
            dimension: 'COLUMNS',
            length: neededCols - currentCols,
          },
        },
      ],
    });
  }
}

function normalizeHeaderKey(key: string): string {
  return String(key || '').replace(/_/g, '').toLowerCase().trim();
}

export interface BulkUpsertOptions {
  updateExisting?: boolean;
  preserveExistingOnEmpty?: boolean;
  ensureHeaders?: string[];
  normalizeKey?: (value: any) => string;
  idField?: string;
}

export interface BulkUpsertResult {
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: number;
  addedHeaders: string[];
  changedDetails: { key: string; fields: string[] }[];
  records: any[];
}

export async function bulkUpsertSheet(
  tableOrSheetName: string,
  keyField: string,
  incomingRecords: Record<string, any>[],
  options: BulkUpsertOptions = {}
): Promise<BulkUpsertResult> {
  const sheetName = SHEET_NAMES[tableOrSheetName] || tableOrSheetName;
  const {
    updateExisting = true,
    preserveExistingOnEmpty = true,
    ensureHeaders = [],
    normalizeKey = (v: any) => String(v ?? '').trim().toUpperCase(),
    idField = 'id',
  } = options;

  const data = await apiRequest('GET', `values/${sheetName}!A:ZZ?alt=json`);
  const rawRows: any[][] = data.values ? data.values.map((r: any[]) => [...r]) : [];
  if (rawRows.length === 0) {
    throw new Error(`La hoja "${sheetName}" está vacía o no tiene cabeceras.`);
  }

  const headers: string[] = rawRows[0].map((h: any) => String(h ?? '').trim());
  const addedHeaders: string[] = [];

  for (const newHeader of ensureHeaders) {
    const exists = headers.some(h => normalizeHeaderKey(h) === normalizeHeaderKey(newHeader));
    if (!exists) {
      headers.push(newHeader);
      addedHeaders.push(newHeader);
    }
  }
  rawRows[0] = headers;

  const prevRowCount = rawRows.length;
  const keyColIdx = headers.findIndex(h => normalizeHeaderKey(h) === normalizeHeaderKey(keyField));
  if (keyColIdx === -1) {
    throw new Error(`Columna llave "${keyField}" no encontrada en la hoja "${sheetName}".`);
  }
  const idColIdx = headers.findIndex(h => normalizeHeaderKey(h) === normalizeHeaderKey(idField));

  const existingByKey = new Map<string, number>();
  let maxId = 0;
  for (let i = 1; i < rawRows.length; i++) {
    if (rawRows[i].length > headers.length) {
      rawRows[i] = rawRows[i].slice(0, headers.length);
    } else {
      while (rawRows[i].length < headers.length) rawRows[i].push('');
    }
    const k = normalizeKey(rawRows[i][keyColIdx]);
    if (k) existingByKey.set(k, i);
    if (idColIdx !== -1) {
      const parsed = parseInt(String(rawRows[i][idColIdx]), 10);
      if (!isNaN(parsed) && parsed > maxId) maxId = parsed;
    }
  }

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  const changedDetails: { key: string; fields: string[] }[] = [];

  const headerNorms = headers.map(h => normalizeHeaderKey(h));

  for (const rawPayload of incomingRecords) {
    const serialized: Record<string, any> = {};
    const serializedNormMap = new Map<string, string>();
    for (const k of Object.keys(rawPayload)) {
      const val = rawPayload[k];
      serialized[k] = typeof val === 'object' && val !== null ? JSON.stringify(val) : val;
      serializedNormMap.set(normalizeHeaderKey(k), k);
    }

    const keyPayloadName = serializedNormMap.get(normalizeHeaderKey(keyField));
    const recordKey = keyPayloadName !== undefined ? normalizeKey(serialized[keyPayloadName]) : '';
    if (!recordKey) {
      skipped++;
      continue;
    }

    const existingRowIdx = existingByKey.get(recordKey);

    if (existingRowIdx !== undefined) {
      if (!updateExisting) {
        skipped++;
        continue;
      }
      const row = rawRows[existingRowIdx];
      const changedFields: string[] = [];
      headers.forEach((header, colIdx) => {
        if (colIdx === idColIdx) return;
        const pKey = serializedNormMap.get(headerNorms[colIdx]);
        if (pKey === undefined) return;
        let val = serialized[pKey];
        const isEmpty = val === null || val === undefined || String(val).trim() === '';
        if (isEmpty && preserveExistingOnEmpty) return;
        if (sheetName.toUpperCase() === 'USUARIOS' && header.toLowerCase() === 'rol') {
          if (val === 'ADMIN') val = '1';
          else if (val === 'CAPTURISTA') val = '2';
        }
        const nextStr = val !== null && val !== undefined ? String(val).trim() : '';
        const prevStr = row[colIdx] !== null && row[colIdx] !== undefined ? String(row[colIdx]).trim() : '';
        if (nextStr !== prevStr) {
          row[colIdx] = val !== null && val !== undefined ? val : '';
          changedFields.push(header);
        }
      });
      if (changedFields.length > 0) {
        updated++;
        changedDetails.push({ key: recordKey, fields: changedFields });
      } else {
        unchanged++;
      }
    } else {
      maxId++;
      const secondaryIdColIdx =
        sheetName.toUpperCase() === 'CASILLAS'
          ? headers.findIndex(h => normalizeHeaderKey(h) === 'id')
          : -1;
      const newRow = headers.map((header, colIdx) => {
        if (colIdx === idColIdx || (secondaryIdColIdx !== -1 && colIdx === secondaryIdColIdx)) {
          const pKey = serializedNormMap.get(headerNorms[colIdx]);
          const providedId = pKey !== undefined ? serialized[pKey] : null;
          return providedId !== null && providedId !== undefined && String(providedId).trim() !== ''
            ? providedId
            : maxId;
        }
        const pKey = serializedNormMap.get(headerNorms[colIdx]);
        if (pKey === undefined) return '';
        let val = serialized[pKey];
        if (sheetName.toUpperCase() === 'USUARIOS' && header.toLowerCase() === 'rol') {
          if (val === 'ADMIN') val = '1';
          else if (val === 'CAPTURISTA') val = '2';
        }
        return val !== null && val !== undefined ? val : '';
      });
      rawRows.push(newRow);
      existingByKey.set(recordKey, rawRows.length - 1);
      inserted++;
    }
  }

  if (inserted > 0 || updated > 0 || addedHeaders.length > 0) {
    const endCol = colIndexToLetter(headers.length - 1);
    await ensureSheetColumns(sheetName, headers.length);
    await apiRequest(
      'PUT',
      `values/${sheetName}!A1:${endCol}${rawRows.length}?valueInputOption=RAW`,
      { values: rawRows }
    );
    if (prevRowCount > rawRows.length) {
      await apiRequest('POST', `values/${sheetName}!A${rawRows.length + 1}:${endCol}${prevRowCount}:clear`);
    }
  }

  clearCache(sheetName);

  const records = rawRows.slice(1).map(row => {
    const obj: any = {};
    headers.forEach((header, index) => {
      obj[header] = row[index] !== undefined ? row[index] : '';
    });
    return transformKeysToSnakeCase(obj);
  });

  return { inserted, updated, unchanged, skipped, addedHeaders, changedDetails, records };
}

async function fetchSheet(sheetName: string): Promise<any[]> {
  if (cachedData[sheetName]) return cachedData[sheetName];

  try {
    const data = await apiRequest('GET', `values/${sheetName}!A:ZZ?alt=json`);
    if (!data.values || data.values.length === 0) return [];
    const headers = data.values[0];
    const rows = data.values.slice(1);
    const result = rows.map(row => {
      const obj: any = {};
      headers.forEach((header: string, index: number) => {
        obj[header] = row[index] !== undefined ? row[index] : '';
      });
      return transformKeysToSnakeCase(obj);
    });
    cachedData[sheetName] = result;
    return result;
  } catch (error) {
    console.error(`Error fetching sheet ${sheetName}:`, error);
    return [];
  }
}

function transformKeysToSnakeCase(obj: any): any {
  const newObj: any = {};
  for (const key in obj) {
    const snakeKey = key.replace(/([A-Z])/g, '_$1').toLowerCase();
    newObj[snakeKey] = obj[key];
  }
  return newObj;
}

// Funciones utilitarias limpiadas

async function saveRecordInSheet(sheetName: string, idField: string, idVal: number | null, payload: any): Promise<any> {
  const data = await apiRequest('GET', `values/${sheetName}!A:ZZ?alt=json`);
  const rawRows: any[][] = data.values || [];
  if (rawRows.length === 0) {
    throw new Error(`La hoja "${sheetName}" está vacía o no tiene cabeceras.`);
  }

  const headers: string[] = rawRows[0];
  const idColIndex = headers.findIndex(h => h.toLowerCase() === idField.toLowerCase());
  if (idColIndex === -1) {
    throw new Error(`Columna de ID "${idField}" no encontrada en la hoja "${sheetName}".`);
  }

  // Clonar y serializar objetos/arreglos a strings JSON
  const serializedPayload = { ...payload };
  for (const key in serializedPayload) {
    if (typeof serializedPayload[key] === 'object' && serializedPayload[key] !== null) {
      serializedPayload[key] = JSON.stringify(serializedPayload[key]);
    }
  }

  let rowIndex = -1;
  if (idVal !== null && idVal !== undefined) {
    for (let i = 1; i < rawRows.length; i++) {
      if (String(rawRows[i][idColIndex]) === String(idVal)) {
        rowIndex = i;
        break;
      }
    }
  }

  if (rowIndex !== -1) {
    // Es actualización
    const rowToUpdate = rawRows[rowIndex];
    while (rowToUpdate.length < headers.length) {
      rowToUpdate.push('');
    }
    headers.forEach((header, colIdx) => {
      const keyInPayload = Object.keys(serializedPayload).find(
        k => k.toLowerCase() === header.toLowerCase() ||
             k.replace(/_/g, '').toLowerCase() === header.replace(/_/g, '').toLowerCase()
      );
      if (keyInPayload !== undefined) {
        let val = serializedPayload[keyInPayload];
        if (sheetName.toUpperCase() === 'USUARIOS' && header.toLowerCase() === 'rol') {
          if (val === 'ADMIN') val = '1';
          else if (val === 'CAPTURISTA') val = '2';
        }
        rowToUpdate[colIdx] = val !== null && val !== undefined ? val : '';
      }
    });
  } else {
    // Es inserción (nuevo registro)
    let nextId = 1;
    if (sheetName.toUpperCase() === 'CASILLAS') {
      const idIdx = headers.findIndex(h => h.toLowerCase() === 'id');
      const casillaIdIdx = headers.findIndex(h => h.toLowerCase() === 'casilla_id');
      for (let i = 1; i < rawRows.length; i++) {
        const curCasillaId = parseInt(rawRows[i][casillaIdIdx]) || 0;
        const curId = idIdx !== -1 ? (parseInt(rawRows[i][idIdx]) || 0) : 0;
        const maxOfRow = Math.max(curCasillaId, curId);
        if (maxOfRow >= nextId) {
          nextId = maxOfRow + 1;
        }
      }
      serializedPayload['id'] = nextId;
      serializedPayload['casilla_id'] = nextId;
    } else {
      for (let i = 1; i < rawRows.length; i++) {
        const curId = parseInt(rawRows[i][idColIndex]) || 0;
        if (curId >= nextId) {
          nextId = curId + 1;
        }
      }
      serializedPayload[idField] = nextId;
    }

    const newRow = headers.map(header => {
      const keyInPayload = Object.keys(serializedPayload).find(
        k => k.toLowerCase() === header.toLowerCase() ||
             k.replace(/_/g, '').toLowerCase() === header.replace(/_/g, '').toLowerCase()
      );
      if (keyInPayload !== undefined) {
        let val = serializedPayload[keyInPayload];
        if (sheetName.toUpperCase() === 'USUARIOS' && header.toLowerCase() === 'rol') {
          if (val === 'ADMIN') val = '1';
          else if (val === 'CAPTURISTA') val = '2';
        }
        return val !== null && val !== undefined ? val : '';
      }
      return '';
    });
    rawRows.push(newRow);
  }

  // Sobrescribir la hoja completa (PUT primero para no perder datos si falla)
  for (let i = 0; i < rawRows.length; i++) {
    if (rawRows[i].length > headers.length) rawRows[i] = rawRows[i].slice(0, headers.length);
  }
  const endCol = colIndexToLetter(Math.max(headers.length - 1, 25));
  await ensureSheetColumns(sheetName, headers.length);
  await apiRequest('PUT', `values/${sheetName}!A1:${endCol}${rawRows.length}?valueInputOption=RAW`, { values: rawRows });

  clearCache(sheetName);

  const finalRowIdx = rowIndex !== -1 ? rowIndex : rawRows.length - 1;
  const finalRow = rawRows[finalRowIdx];
  const obj: any = {};
  headers.forEach((header, index) => {
    obj[header] = finalRow[index] !== undefined ? finalRow[index] : '';
  });
  return transformKeysToSnakeCase(obj);
}

function createQueryBuilder(tableName: string) {
  const filters: { field: string; value: any }[] = [];
  let queryAction: 'select' | 'delete' = 'select';
  let singleResult = false;
  let updateData: any = null;

  const execute = async () => {
    const sheetName = SHEET_NAMES[tableName] || tableName;

    // Lógica para actualizar registros
    if (updateData) {
      try {
        const data = await apiRequest('GET', `values/${sheetName}!A:ZZ?alt=json`);
        const rawRows = data.values || [];
        if (rawRows.length === 0) {
          return { data: [], error: new Error(`La hoja "${sheetName}" está vacía.`) };
        }
        const headers = rawRows[0];

        const filterIndices = filters.map(f => {
          const idx = headers.findIndex((h: string) => h.toLowerCase() === f.field.toLowerCase() ||
            h.replace(/_/g, '').toLowerCase() === f.field.replace(/_/g, '').toLowerCase());
          return { field: f.field, value: f.value, index: idx };
        }).filter(f => f.index !== -1);

        let updatedCount = 0;
        const serializedUpdate = { ...updateData };
        for (const k in serializedUpdate) {
          if (typeof serializedUpdate[k] === 'object' && serializedUpdate[k] !== null) {
            serializedUpdate[k] = JSON.stringify(serializedUpdate[k]);
          }
        }

        for (let i = 1; i < rawRows.length; i++) {
          const row = rawRows[i];
          let matches = true;
          for (const f of filterIndices) {
            if (String(row[f.index] !== undefined ? row[f.index] : '') !== String(f.value)) {
              matches = false;
              break;
            }
          }

          if (matches) {
            updatedCount++;
            while (row.length < headers.length) {
              row.push('');
            }
            headers.forEach((header: string, colIdx: number) => {
              const keyInPayload = Object.keys(serializedUpdate).find(
                k => k.toLowerCase() === header.toLowerCase() ||
                     k.replace(/_/g, '').toLowerCase() === header.replace(/_/g, '').toLowerCase()
              );
              if (keyInPayload !== undefined) {
                let val = serializedUpdate[keyInPayload];
                if (tableName === 'usuarios' && header.toLowerCase() === 'rol') {
                  if (val === 'ADMIN') val = '1';
                  else if (val === 'CAPTURISTA') val = '2';
                }
                row[colIdx] = val !== null && val !== undefined ? val : '';
              }
            });
          }
        }

        if (updatedCount > 0) {
          for (let i = 0; i < rawRows.length; i++) {
            if (rawRows[i].length > headers.length) rawRows[i] = rawRows[i].slice(0, headers.length);
          }
          const endCol = colIndexToLetter(Math.max(headers.length - 1, 25));
          await ensureSheetColumns(sheetName, headers.length);
          await apiRequest('PUT', `values/${sheetName}!A1:${endCol}${rawRows.length}?valueInputOption=RAW`, { values: rawRows });
          console.log(`[Update Builder] ${sheetName}: ${updatedCount} fila(s) actualizada(s)`);
        }
        clearCache(sheetName);

        // Retornar las filas coincidentes después de la actualización
        const updatedRows = await fetchSheet(sheetName);
        let transformedRows = updatedRows.map(row => transformKeysToSnakeCase(row));
        for (const f of filters) {
          transformedRows = transformedRows.filter(row =>
            String(row[f.field]) === String(f.value)
          );
        }
        const result = singleResult ? (transformedRows[0] || null) : transformedRows;
        return { data: result, error: null };
      } catch (e: any) {
        console.error(`[Update Builder Error] ${sheetName}:`, e);
        return { data: null, error: e };
      }
    }

    const rows = await fetchSheet(sheetName);
    const allRows = rows.map(row => transformKeysToSnakeCase(row));

    if (queryAction === 'delete') {
      const matchesAll = (row: any) =>
        filters.length > 0 && filters.every(f => String(row[f.field]) === String(f.value));
      const remainingRows = allRows.filter(row => !matchesAll(row));
      const deletedCount = allRows.length - remainingRows.length;
      if (deletedCount > 0) {
        try {
          const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
          if (headers.length > 0) {
            const endCol = colIndexToLetter(headers.length - 1);
            const values = [headers, ...remainingRows.map(r => headers.map(h => r[h] ?? ''))];
            await apiRequest('PUT', `values/${sheetName}!A1:${endCol}${values.length}?valueInputOption=RAW`, { values });
            if (allRows.length > remainingRows.length) {
              await apiRequest('POST', `values/${sheetName}!A${values.length + 1}:${endCol}${allRows.length + 1}:clear`);
            }
          }
          console.log(`[Delete] ${sheetName}: ${deletedCount} fila(s) eliminada(s)`);
        } catch (e: any) {
          console.warn('[Delete] Error al sincronizar con Google Sheets:', e);
          return { data: null, error: e };
        }
      }
      clearCache(sheetName);
      return { data: remainingRows, error: null };
    }

    let transformedRows = allRows;
    for (const f of filters) {
      transformedRows = transformedRows.filter(row =>
        String(row[f.field]) === String(f.value)
      );
    }

    const result = singleResult ? (transformedRows[0] || null) : transformedRows;
    return { data: result, error: null };
  };

  const builder: any = {
    select(_columns?: string) { queryAction = 'select'; return builder; },
    eq(field: string, value: any) { filters.push({ field, value }); return builder; },
    single() { singleResult = true; return builder; },
    delete() { queryAction = 'delete'; return builder; },
    update(values: Record<string, any>) {
      queryAction = 'select';
      updateData = values;
      return builder;
    },
    then(resolve: Function, reject: Function) { return execute().then(resolve, reject); }
  };

  return builder;
}

const SHEET_NAMES: Record<string, string> = {
  usuarios: 'USUARIOS', df: 'DF', dl: 'DL', municipios: 'MUNICIPIO',
  secciones: 'SECCIONES', casillas: 'CASILLAS', rg: 'RG', rc: 'RC',
  rutas: 'RUTAS', rol: 'ROL'
};

export const sheetsClient = {
  from: (table: string) => createQueryBuilder(table),

  bulkUpsert: bulkUpsertSheet,

  get connected(): boolean { return !!oauthToken; },

  async connectGoogle(): Promise<boolean> {
    try {
      await getTokenClient();
      return true;
    } catch {
      return false;
    }
  },

  auth: {
    signInWithPassword: async (credentials: { email: string; password: string }) => {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(credentials)
        });
        
        if (res.ok) {
          const data = await res.json();
          localStorage.setItem('seebc_token', data.token);
          const normalizedRol =
            String(data.user.rol) === '1' || String(data.user.rol).toUpperCase() === 'ADMIN'
              ? 'ADMIN'
              : String(data.user.rol) === '2' || String(data.user.rol).toUpperCase() === 'CAPTURISTA'
                ? 'CAPTURISTA'
                : (data.user.rol || 'CAPTURISTA');
          const normalizedUser = { ...data.user, rol: normalizedRol };
          return {
            data: {
              user: { id: normalizedUser.id, email: normalizedUser.usuario, user_metadata: { usuario: normalizedUser.usuario, rol: normalizedRol }, ...normalizedUser },
              session: { access_token: data.token, refresh_token: '', expires_at: 0, expires_in: 0, token_type: 'bearer' }
            },
            error: null
          };
        }

        if (res.status === 401 || res.status === 403) {
          const data = await res.json().catch(() => ({}));
          return { data: { user: null, session: null }, error: { message: data.error || 'Credenciales no válidas.' } as any };
        }
      } catch {
        // Si /api/auth/login no está disponible localmente, usar fallback contra USUARIOS en Google Sheets
      }

      try {
        const { data: usuarios } = await sheetsClient.from('usuarios').select();
        const username = credentials.email.split('@')[0].toLowerCase();
        const user = (usuarios as any[])?.find(
          (u: any) => String(u.usuario).toLowerCase() === username
        );
        const isMatch = user && user.contrasena && (
          user.contrasena.startsWith('$2')
            ? bcrypt.compareSync(credentials.password, user.contrasena)
            : user.contrasena === credentials.password
        );
        if (!isMatch) {
          return { data: { user: null, session: null }, error: { message: 'Credenciales no válidas.' } as any };
        }
        const normalizedRol =
          String(user.rol) === '1' || String(user.rol).toUpperCase() === 'ADMIN'
            ? 'ADMIN'
            : String(user.rol) === '2' || String(user.rol).toUpperCase() === 'CAPTURISTA'
              ? 'CAPTURISTA'
              : (user.rol || 'CAPTURISTA');
        return {
          data: {
            user: { id: user.user_id || user.id, email: username, user_metadata: { usuario: user.usuario, rol: normalizedRol }, ...user, rol: normalizedRol },
            session: { access_token: user.user_id || user.id, refresh_token: '', expires_at: 0, expires_in: 0, token_type: 'bearer' }
          },
          error: null
        };
      } catch {
        return { data: { user: null, session: null }, error: { message: 'Error al conectar con el servidor de autenticación.' } as any };
      }
    },
    signOut: async () => { oauthToken = null; return { error: null }; },
    onAuthStateChange: (_callback: (event: string, session: any) => void) => {
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
    getSession: async () => { return { data: { session: null }, error: null }; }
  },

  rpc: async (functionName: string, params: any): Promise<any> => {
    if (functionName === 'validate_login') {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: params.p_usuario, password: params.p_contrasena })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.user) {
            localStorage.setItem('seebc_token', data.token);
            const normalizedRol =
              String(data.user.rol) === '1' || String(data.user.rol).toUpperCase() === 'ADMIN'
                ? 'ADMIN'
                : String(data.user.rol) === '2' || String(data.user.rol).toUpperCase() === 'CAPTURISTA'
                  ? 'CAPTURISTA'
                  : (data.user.rol || 'CAPTURISTA');
            return { data: { ...data.user, rol: normalizedRol }, error: null };
          }
        }
        if (res.status === 401 || res.status === 403) {
          const errData = await res.json().catch(() => ({}));
          return { data: null, error: { message: errData.error || 'Credenciales no válidas.' } };
        }
      } catch {
        // Backend local no disponible; usar validación directa contra hoja USUARIOS
      }

      const { data: usuarios } = await sheetsClient.from('usuarios').select();
      const user = (usuarios as any[])?.find(
        (u: any) => String(u.usuario).toLowerCase() === String(params.p_usuario).toLowerCase()
      );

      const isMatch = user && user.contrasena && (
        user.contrasena.startsWith('$2')
          ? bcrypt.compareSync(params.p_contrasena, user.contrasena)
          : user.contrasena === params.p_contrasena
      );

      if (isMatch) {
        const normalizedRol =
          String(user.rol) === '1' || String(user.rol).toUpperCase() === 'ADMIN'
            ? 'ADMIN'
            : String(user.rol) === '2' || String(user.rol).toUpperCase() === 'CAPTURISTA'
              ? 'CAPTURISTA'
              : (user.rol || 'CAPTURISTA');
        return {
          data: {
            id: user.id,
            usuario: user.usuario,
            nombre_completo: user.nombre_completo || user.usuario,
            rol: normalizedRol,
            user_id: user.user_id,
            municipio: user.municipio
          },
          error: null
        };
      }
      return { data: null, error: { message: 'Credenciales no válidas.' } };
    }

    if (functionName === 'save_rg_secure') {
      try {
        const data = await saveRecordInSheet('RG', 'id', params.p_id, params.p_payload);
        return { data, error: null };
      } catch (e: any) {
        return { data: null, error: e };
      }
    }

    if (functionName === 'save_rc_secure') {
      try {
        const data = await saveRecordInSheet('RC', 'id', params.p_id, params.p_payload);
        return { data, error: null };
      } catch (e: any) {
        return { data: null, error: e };
      }
    }

    if (functionName === 'save_ruta_secure') {
      try {
        const data = await saveRecordInSheet('RUTAS', 'id', params.p_id, params.p_payload);
        return { data, error: null };
      } catch (e: any) {
        return { data: null, error: e };
      }
    }

    if (functionName === 'save_casilla_secure') {
      try {
        const data = await saveRecordInSheet('CASILLAS', 'casilla_id', params.p_id, params.p_payload);
        return { data, error: null };
      } catch (e: any) {
        return { data: null, error: e };
      }
    }

    if (functionName === 'save_user') {
      const p_id = params.p_id || null;
      let hashedContrasena = params.p_password;
      if (hashedContrasena && !hashedContrasena.startsWith('$2')) {
        const salt = bcrypt.genSaltSync(6);
        hashedContrasena = bcrypt.hashSync(hashedContrasena, salt);
      }
      const payload = {
        usuario: params.p_usuario,
        contrasena: hashedContrasena,
        rol: params.p_rol === 'ADMIN' ? '1' : '2',
        nombre_completo: params.p_nombre_completo,
        municipio: params.p_municipio,
        correo: `${params.p_usuario}@outlook.com`,
        user_id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Math.random().toString(36).substring(2)
      };
      try {
        const data = await saveRecordInSheet('USUARIOS', 'id', p_id && p_id > 0 ? p_id : null, payload);
        return { data, error: null };
      } catch (e: any) {
        return { data: null, error: e };
      }
    }

    return { data: null, error: new Error(`RPC function "${functionName}" no soportada.`) };
  }
};

export default sheetsClient;