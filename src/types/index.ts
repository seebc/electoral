
export interface Municipio {
  id: number | string;
  municipio: string;
}

export interface DistritoFederal {
  id: number | string;
  df: number;
}

export interface DistritoLocal {
  id: number | string;
  dl: number;
}

export interface Seccion {
  id: number;
  municipio_id: number;
}

export interface Casilla {
  casilla_id: number;
  casilla: string;
  municipio: number;
  df: number;
  dl: number;
  ubicación?: string;
}

export interface RepresentanteGeneral {
  id: number;
  nombre: string;
  apellido_paterno: string;
  apellido_materno?: string;
  clave_elector: string;
  curp?: string;
  numero_credencial?: string;
  cic?: string;
  telefono?: string;
  correo_electronico?: string;
  seccion_id: number;
  municipio_id: number | string;
  df_id: number;
  dl_id: number;
  dl_ids?: string;
  ruta?: string;
  calle?: string;
  num_ext?: string;
  num_int?: string;
  colonia?: string;
  cp?: string;
  codigo_postal?: string;
  credencial_vigente?: boolean | string;
  es_militante?: boolean | string;
  autoriza_propaganda?: boolean | string;
  tipo_propaganda?: string;
  firma_capturada?: boolean | string;
  fecha_captura?: string;
  banco?: string;
  clabe?: string;
  capturado_por?: string;
  capturista_id?: number;
}

export interface RepresentanteCasilla {
  id: number;
  nombre: string;
  apellido_paterno: string;
  apellido_materno?: string;
  clave_elector: string;
  curp?: string;
  telefono?: string;
  correo_electronico?: string;
  casilla_id: number;
  seccion_id?: number | string;
  municipio_id?: number | string;
  df_id?: number | string;
  dl_id?: number | string;
  ruta?: string;
  numero_ruta?: string;
  tipo_nombramiento: string;
  fecha_captura?: string;
  banco?: string;
  clabe?: string;
  capturado_por?: string;
  capturista_id?: number;
}

export interface Ruta {
  id: number;
  nombre_ruta: string;
  municipio_id: number;
  representante_general_id: number;
  casillas_asignada: number[];
  capturista_id?: number;
}

export interface Usuario {
  id: number;
  usuario: string;
  rol: 'ADMIN' | 'CAPTURISTA';
  nombre_completo?: string;
}
