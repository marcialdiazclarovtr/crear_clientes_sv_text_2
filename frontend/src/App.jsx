import './App.css';
import { useState } from 'react';
import { URL_AUTOMATIZACIONES_QA } from "./config";

function createEmptyRow() {
  return {
    id: Date.now() + Math.random(),
    rut: '',
    nombre: '',
    apellido: '',
    email: '',
    telefono: '',
    password: '',
    checked: false,
    existeEnSSO: null,
    loading: false,
    status: '',
    statusType: '',
  };
}

function App() {
  const [rows, setRows] = useState([createEmptyRow()]);
  const [logs, setLogs] = useState([]);
  const [processing, setProcessing] = useState(false);

  const updateRow = (id, updates) => {
    setRows(prev => prev.map(r => r.id === id ? { ...r, ...updates } : r));
  };

  const addRow = () => {
    setRows(prev => [...prev, createEmptyRow()]);
  };

  const removeRow = (id) => {
    setRows(prev => prev.length > 1 ? prev.filter(r => r.id !== id) : prev);
  };

  // ─── Formateo de RUT por fila ───
  const handleRutChange = (id, rawValue) => {
    let value = rawValue.replace(/\./g, '').replace(/-/g, '');
    value = value.replace(/[^0-9kK]/g, '');

    if (value.length < 2) {
      updateRow(id, { rut: value, existeEnSSO: null, status: '' });
      return;
    }

    let body = value.slice(0, -1);
    let dv = value.slice(-1).toUpperCase();
    const formatted = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + dv;
    updateRow(id, { rut: formatted, existeEnSSO: null, status: '' });
  };

  // ─── Validación Módulo 11 ───
  const isRutValid = (rut) => {
    if (!rut || rut.trim() === '') return { valid: false, error: '' };
    let clean = rut.replace(/\./g, '').replace(/-/g, '');
    if (clean.length < 2) return { valid: false, error: 'RUT incompleto' };

    let body = clean.slice(0, -1);
    let dv = clean.slice(-1).toUpperCase();
    let suma = 0, multiplo = 2;
    for (let i = body.length - 1; i >= 0; i--) {
      suma += parseInt(body.charAt(i)) * multiplo;
      multiplo = multiplo === 7 ? 2 : multiplo + 1;
    }
    let expected = 11 - (suma % 11);
    let calc = expected === 11 ? '0' : (expected === 10 ? 'K' : expected.toString());
    if (calc !== dv) return { valid: false, error: 'RUT inválido' };
    return { valid: true, error: '' };
  };

  // ─── Buscar en SSO al salir del campo RUT ───
  const handleRutBlur = async (id) => {
    const row = rows.find(r => r.id === id);
    if (!row || !row.rut.trim()) return;

    const { valid, error } = isRutValid(row.rut);
    if (!valid) {
      updateRow(id, { status: error, statusType: 'error' });
      return;
    }

    updateRow(id, { loading: true, status: 'Buscando en SSO...', statusType: 'info' });

    try {
      const response = await fetch('http://127.0.0.1:8005/api/clientes/buscar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rut: row.rut })
      });
      const data = await response.json();

      if (data.logs) setLogs(prev => [...prev, ...data.logs]);

      if (data.success && data.encontrado) {
        updateRow(id, {
          nombre: data.sso_nombre || '',
          apellido: data.sso_apellido || '',
          email: data.sso_email || '',
          telefono: data.sso_telefono || '',
          password: '',
          existeEnSSO: true,
          loading: false,
          status: 'Cliente encontrado en SSO. Ingrese nueva contraseña.',
          statusType: 'success',
        });
      } else if (data.success && !data.encontrado) {
        updateRow(id, {
          nombre: '', apellido: '', email: '', telefono: '', password: '',
          existeEnSSO: false,
          loading: false,
          status: 'Cliente no existe en SSO. Complete los datos.',
          statusType: 'info',
        });
      } else {
        updateRow(id, {
          loading: false,
          status: data.error || 'Error al buscar',
          statusType: 'error',
        });
      }
    } catch (err) {
      updateRow(id, { loading: false, status: 'Error de conexión', statusType: 'error' });
    }
  };

  // ─── Validaciones puras (sin estado) ───
  const hasTildes = (value) => /[áéíóúÁÉÍÓÚñÑ]/.test(value);
  const isTelefonoValid = (value) => value === '' || /^56\d{9}$/.test(value);
  const isPasswordValid = (value) => value === '' || (value.length >= 8 && value.length <= 16);

  // ─── Validar si una fila está lista para procesar ───
  const isRowReady = (row) => {
    if (row.existeEnSSO === null) return false;
    if (!row.rut || !row.nombre || !row.apellido || !row.email || !row.telefono || !row.password) return false;
    if (hasTildes(row.nombre) || hasTildes(row.apellido)) return false;
    if (!isTelefonoValid(row.telefono)) return false;
    if (!isPasswordValid(row.password) || row.password === '') return false;
    return true;
  };

  const checkedAndReady = rows.filter(r => r.checked && isRowReady(r));

  const allChecked =
    rows.length > 0 && rows.every(r => r.checked);

  const toggleAllRows = (checked) => {
    setRows(prev =>
      prev.map(row => ({
        ...row,
        checked
      }))
    );
  };

  // ─── Procesar clientes seleccionados ───
  const handleProcessSelected = async () => {
    const selected = rows.filter(r => r.checked && r.existeEnSSO !== null);
    if (selected.length === 0) return;

    setProcessing(true);

    for (const row of selected) {
      updateRow(row.id, { status: 'Procesando...', statusType: 'info' });

      try {
        let response, data;

        if (row.existeEnSSO === false) {
          response = await fetch('http://127.0.0.1:8005/api/clientes/agregar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rut: row.rut,
              nombre: row.nombre,
              apellido: row.apellido,
              email: row.email,
              telefono: row.telefono,
              password: row.password
            })
          });
        } else {
          response = await fetch('http://127.0.0.1:8005/api/clientes/actualizar-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rut: row.rut,
              email: row.email,
              password: row.password
            })
          });
        }

        data = await response.json();
        if (data.logs) setLogs(prev => [...prev, ...data.logs]);

        if (data.success) {
          const msg = row.existeEnSSO === false
            ? `Creado en SSO y Sucursal Virtual (Email: ${data.db_email}, Pass: ${data.db_password})`
            : `Actualizado en Sucursal Virtual (Email: ${data.db_email}, Pass: ${data.db_password})`;
          updateRow(row.id, { status: msg, statusType: 'success' });
        } else {
          updateRow(row.id, { status: data.error || 'Error al procesar', statusType: 'error' });
        }
      } catch (err) {
        updateRow(row.id, { status: 'Error de conexión', statusType: 'error' });
      }
    }

    setProcessing(false);
  };

  return (
    <div className="app">
      <button
        onClick={() => window.location.href = URL_AUTOMATIZACIONES_QA}
        style={{
          position: 'fixed', top: '20px', left: '20px', zIndex: 9999,
          padding: '10px 20px', background: 'rgba(255,255,255,0.9)',
          border: '1px solid #ccc', borderRadius: '6px', cursor: 'pointer',
          fontWeight: '600', fontSize: '0.95rem',
          boxShadow: '0 2px 6px rgba(0,0,0,0.15)'
        }}
      >
        ← Volver
      </button>

      <div className="page-wrapper-table">
        <div className="container-table">
          <h1 className="title">Creación de clientes en SV Test</h1>

          <div className="table-wrapper">
            <table className="client-table">
              <thead>
                <tr>
                  <th className="col-check">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={(e) => toggleAllRows(e.target.checked)}
                      title={allChecked ? "Deseleccionar todos" : "Seleccionar todos"}
                    />
                  </th>
                  <th className="col-rut">RUT</th>
                  <th className="col-nombre">Nombre</th>
                  <th className="col-apellido">Apellido</th>
                  <th className="col-email">Email</th>
                  <th className="col-telefono">Teléfono</th>
                  <th className="col-password">Contraseña</th>
                  <th className="col-actions"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={row.loading ? 'row-loading' : ''}>
                    <td className="col-check">
                      <input
                        type="checkbox"
                        checked={row.checked}
                        onChange={(e) => updateRow(row.id, { checked: e.target.checked })}
                      />
                    </td>
                    <td className="col-rut">
                      <input
                        type="text"
                        placeholder="12.345.678-9"
                        className="table-input"
                        value={row.rut}
                        onChange={(e) => handleRutChange(row.id, e.target.value)}
                        onBlur={() => handleRutBlur(row.id)}
                        disabled={row.loading || processing}
                      />
                    </td>
                    <td className="col-nombre">
                      <input
                        type="text"
                        placeholder="Nombre"
                        className={`table-input ${hasTildes(row.nombre) ? 'input-error' : ''}`}
                        value={row.nombre}
                        onChange={(e) => updateRow(row.id, { nombre: e.target.value })}
                        disabled={row.loading || processing}
                      />
                    </td>
                    <td className="col-apellido">
                      <input
                        type="text"
                        placeholder="Apellido"
                        className={`table-input ${hasTildes(row.apellido) ? 'input-error' : ''}`}
                        value={row.apellido}
                        onChange={(e) => updateRow(row.id, { apellido: e.target.value })}
                        disabled={row.loading || processing}
                      />
                    </td>
                    <td className="col-email">
                      <input
                        type="email"
                        placeholder="email@ejemplo.cl"
                        className="table-input"
                        value={row.email}
                        onChange={(e) => updateRow(row.id, { email: e.target.value })}
                        disabled={row.loading || processing}
                      />
                    </td>
                    <td className="col-telefono">
                      <input
                        type="tel"
                        placeholder="56912345678"
                        className={`table-input ${row.telefono && !isTelefonoValid(row.telefono) ? 'input-error' : ''}`}
                        value={row.telefono}
                        onChange={(e) => updateRow(row.id, { telefono: e.target.value })}
                        disabled={row.loading || processing}
                      />
                    </td>
                    <td className="col-password">
                      <input
                        type="password"
                        placeholder="8-16 caracteres"
                        className={`table-input ${row.password && !isPasswordValid(row.password) ? 'input-error' : ''}`}
                        value={row.password}
                        onChange={(e) => updateRow(row.id, { password: e.target.value })}
                        disabled={row.loading || processing}
                      />
                    </td>
                    <td className="col-actions">
                      <button className="btn-add" onClick={addRow} disabled={processing} title="Añadir fila">+</button>
                      <button
                        className="btn-remove"
                        onClick={() => removeRow(row.id)}
                        disabled={rows.length <= 1 || processing}
                        title="Eliminar fila"
                      >−</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {rows.some(r => r.status) && (
            <div className="status-list">
              {rows.filter(r => r.status).map(row => (
                <div key={row.id} className={`status-item status-${row.statusType}`}>
                  <strong>{row.rut || 'Sin RUT'}:</strong> {row.status}
                </div>
              ))}
            </div>
          )}

          {rows.some(r => hasTildes(r.nombre) || hasTildes(r.apellido)) && (
            <span className="error-message">No se pueden ingresar caracteres con tilde ni ñ</span>
          )}
          {rows.some(r => r.telefono && !isTelefonoValid(r.telefono)) && (
            <span className="error-message">El teléfono debe tener 11 dígitos y comenzar con 56</span>
          )}
          {rows.some(r => r.password && !isPasswordValid(r.password)) && (
            <span className="error-message">La contraseña debe tener entre 8 y 16 caracteres</span>
          )}

          <button
            className="button button-process"
            onClick={handleProcessSelected}
            disabled={processing || checkedAndReady.length === 0}
          >
            {processing
              ? 'Procesando...'
              : `Crear/Actualizar ${checkedAndReady.length} cliente(s) en Sucursal Virtual`}
          </button>
        </div>

        {logs.length > 0 && (
          <div className="logs-box">
            <h3 className="logs-title">Logs de ejecución</h3>
            <div className="logs-content">
              {logs.map((line, idx) => (
                <div key={idx} className="log-line">{line}</div>
              ))}
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

export default App;