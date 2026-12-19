'use strict';

const STORAGE_KEY = 'loadlab.session';
const PAGE_SIZE = 10;

const CATEGORY_LABELS = Object.freeze({
  general: 'General',
  finance: 'Finanzas',
  support: 'Soporte',
  sales: 'Ventas',
  other: 'Otros',
});

const STATUS_LABELS = Object.freeze({
  pending: 'Pendiente',
  approved: 'Aprobado',
  rejected: 'Rechazado',
});

const STATUS_CLASSES = Object.freeze({
  pending: 'badge-pending',
  approved: 'badge-approved',
  rejected: 'badge-rejected',
});

const ENTITY_MAP = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
});

const dateFormatter = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const amountFormatter = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const byId = (id) => document.getElementById(id);

const els = {
  authView: byId('auth-view'),
  appView: byId('app-view'),
  sessionBar: byId('session-bar'),
  sessionEmail: byId('session-email'),
  logoutButton: byId('logout-button'),
  tabLogin: byId('tab-login'),
  tabRegister: byId('tab-register'),
  authTitle: byId('auth-title'),
  authForm: byId('auth-form'),
  authEmail: byId('auth-email'),
  authPassword: byId('auth-password'),
  authHint: byId('auth-hint'),
  authError: byId('auth-error'),
  authSubmit: byId('auth-submit'),
  submissionForm: byId('submission-form'),
  fullName: byId('full-name'),
  category: byId('category'),
  amount: byId('amount'),
  notes: byId('notes'),
  notesCount: byId('notes-count'),
  submissionError: byId('submission-error'),
  submissionSubmit: byId('submission-submit'),
  refreshButton: byId('refresh-button'),
  tableBody: byId('submissions-body'),
  tableEmpty: byId('table-empty'),
  tableError: byId('table-error'),
  pageInfo: byId('page-info'),
  prevPage: byId('prev-page'),
  nextPage: byId('next-page'),
  toast: byId('toast'),
};

const state = {
  token: null,
  user: null,
  authMode: 'login',
  page: 1,
  pagination: null,
  requestSeq: 0,
  authBusy: false,
  submitting: false,
  loadingSubmissions: false,
};

let toastTimer = null;

function setAlert(element, message, type = 'error') {
  element.textContent = message;
  element.classList.toggle('alert-error', type === 'error');
  element.classList.toggle('alert-info', type === 'info');
  element.hidden = false;
}

function hideAlert(element) {
  element.hidden = true;
  element.textContent = '';
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3200);
}

function decodeEntities(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/&(amp|lt|gt|quot);/g, (match, entity) => ENTITY_MAP[entity]);
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
  return dateFormatter.format(date);
}

function formatAmount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return typeof value === 'string' ? value : '';
  return amountFormatter.format(number);
}

function saveSession(token, user) {
  state.token = token;
  state.user = user;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, user }));
  } catch {
    state.token = token;
  }
}

function restoreSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (
      parsed
      && typeof parsed.token === 'string'
      && parsed.token.length > 0
      && parsed.user
      && typeof parsed.user.email === 'string'
    ) {
      state.token = parsed.token;
      state.user = parsed.user;
      return;
    }
  } catch {
    clearSession();
    return;
  }
  clearSession();
}

function clearSession() {
  state.token = null;
  state.user = null;
  state.requestSeq += 1;
  state.loadingSubmissions = false;
  state.pagination = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    state.token = null;
  }
}

function syncAuthModeUi(busy = false) {
  const isLogin = state.authMode === 'login';

  els.tabLogin.classList.toggle('is-active', isLogin);
  els.tabLogin.setAttribute('aria-pressed', String(isLogin));
  els.tabRegister.classList.toggle('is-active', !isLogin);
  els.tabRegister.setAttribute('aria-pressed', String(!isLogin));

  els.authTitle.textContent = isLogin ? 'Inicia sesión' : 'Crea tu cuenta';
  els.authHint.hidden = isLogin;
  els.authPassword.autocomplete = isLogin ? 'current-password' : 'new-password';

  els.authSubmit.disabled = busy;
  if (busy) {
    els.authSubmit.textContent = isLogin ? 'Entrando...' : 'Creando cuenta...';
  } else {
    els.authSubmit.textContent = isLogin ? 'Entrar' : 'Crear cuenta y entrar';
  }
}

function showAuth(message = '', type = 'error') {
  els.authView.hidden = false;
  els.appView.hidden = true;
  els.sessionBar.hidden = true;
  els.authPassword.value = '';
  hideAlert(els.authError);
  if (message) setAlert(els.authError, message, type);
  syncAuthModeUi(false);
}

function showApp() {
  els.authView.hidden = true;
  els.appView.hidden = false;
  els.sessionBar.hidden = false;
  els.sessionEmail.textContent = state.user.email;
  els.sessionEmail.title = state.user.email;
  hideAlert(els.authError);
}

function clearTable() {
  els.tableBody.replaceChildren();
  els.tableEmpty.hidden = true;
  hideAlert(els.tableError);
  els.pageInfo.textContent = '';
  els.refreshButton.disabled = false;
  els.prevPage.disabled = true;
  els.nextPage.disabled = true;
}

function handleSessionExpired() {
  if (!state.token) return;
  clearSession();
  state.authMode = 'login';
  state.page = 1;
  els.submissionForm.reset();
  updateNotesCount();
  hideAlert(els.submissionError);
  clearTable();
  showAuth('Tu sesión expiró. Inicia sesión de nuevo.', 'info');
}

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  const options = { method, headers };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  if (auth && state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('No se pudo conectar con el servidor. Comprueba que esté en marcha.');
  }

  const raw = await response.text();
  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const details = data && Array.isArray(data.details) ? data.details : [];
    const detailMessage = details
      .map((detail) => (detail && typeof detail.message === 'string' ? detail.message : ''))
      .filter(Boolean)
      .join(' ');
    const message = detailMessage
      || (data && typeof data.error === 'string' ? data.error : `Error HTTP ${response.status}.`);

    const error = new Error(message || `Error HTTP ${response.status}.`);
    error.status = response.status;
    error.code = data && data.code ? data.code : null;

    if (response.status === 401 && auth) {
      handleSessionExpired();
    }
    throw error;
  }

  return data;
}

function updateNotesCount() {
  els.notesCount.textContent = String(els.notes.value.length);
}

function updatePaginationButtons() {
  const pagination = state.pagination;
  const busy = state.loadingSubmissions;

  els.refreshButton.disabled = busy;
  els.prevPage.disabled = busy || !pagination || !pagination.has_prev;
  els.nextPage.disabled = busy || !pagination || !pagination.has_next;
}

function renderPagination(pagination, rowCount) {
  const total = pagination ? Number(pagination.total) || 0 : 0;
  if (!pagination || total === 0 || rowCount === 0) {
    els.pageInfo.textContent = `${total} registro${total === 1 ? '' : 's'}`;
    return;
  }

  const from = (pagination.page - 1) * pagination.limit + 1;
  const to = from + rowCount - 1;
  els.pageInfo.textContent = `Mostrando ${from}–${to} de ${total} · Página ${pagination.page} de ${pagination.total_pages}`;
}

function createTextCell(text, className) {
  const cell = document.createElement('td');
  if (className) cell.className = className;
  cell.textContent = text;
  return cell;
}

function renderSubmissions(rows) {
  els.tableBody.replaceChildren();

  if (rows.length === 0) {
    els.tableEmpty.hidden = false;
    return;
  }

  els.tableEmpty.hidden = true;
  const fragment = document.createDocumentFragment();

  for (const item of rows) {
    const row = document.createElement('tr');

    const dateCell = document.createElement('td');
    dateCell.className = 'cell-date';
    const time = document.createElement('time');
    if (typeof item.created_at === 'string') time.dateTime = item.created_at;
    time.textContent = formatDate(item.created_at);
    dateCell.appendChild(time);
    row.appendChild(dateCell);

    const fullName = decodeEntities(item.full_name);
    const nameCell = createTextCell(fullName, 'cell-name');
    nameCell.title = fullName;
    row.appendChild(nameCell);

    const category = typeof item.category === 'string' ? item.category : '';
    row.appendChild(createTextCell(CATEGORY_LABELS[category] || category, 'cell-category'));

    row.appendChild(createTextCell(formatAmount(item.amount), 'num cell-amount'));

    const status = typeof item.status === 'string' ? item.status : '';
    const statusCell = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${STATUS_CLASSES[status] || 'badge-neutral'}`;
    badge.textContent = STATUS_LABELS[status] || status || 'Desconocido';
    statusCell.appendChild(badge);
    row.appendChild(statusCell);

    const notes = item.notes ? decodeEntities(item.notes) : '';
    const notesCell = createTextCell(notes || 'Sin notas', notes ? 'cell-notes' : 'cell-notes note-empty');
    if (notes) notesCell.title = notes;
    row.appendChild(notesCell);

    fragment.appendChild(row);
  }

  els.tableBody.appendChild(fragment);
}

function renderLoadingRow() {
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.colSpan = 6;
  cell.className = 'cell-empty';
  cell.textContent = 'Cargando envíos...';
  row.appendChild(cell);
  els.tableBody.replaceChildren(row);
  els.tableEmpty.hidden = true;
}

async function loadSubmissions() {
  if (state.loadingSubmissions) return;

  state.loadingSubmissions = true;
  state.requestSeq += 1;
  const requestId = state.requestSeq;

  hideAlert(els.tableError);
  renderLoadingRow();
  els.pageInfo.textContent = 'Cargando...';
  updatePaginationButtons();

  try {
    const data = await api(`/api/submissions?page=${state.page}&limit=${PAGE_SIZE}`);
    if (requestId !== state.requestSeq || !state.token) return;

    const rows = data && Array.isArray(data.data) ? data.data : [];
    const pagination = data && data.pagination ? data.pagination : null;
    state.pagination = pagination;
    renderSubmissions(rows);
    renderPagination(pagination, rows.length);
  } catch (error) {
    if (requestId !== state.requestSeq || error.status === 401) return;
    state.pagination = null;
    els.tableBody.replaceChildren();
    els.pageInfo.textContent = '';
    setAlert(els.tableError, error.message || 'No se pudieron cargar los envíos.');
  } finally {
    if (requestId === state.requestSeq) {
      state.loadingSubmissions = false;
      updatePaginationButtons();
    }
  }
}

function reloadFromFirstPage() {
  state.page = 1;
  state.loadingSubmissions = false;
  return loadSubmissions();
}

function bindEvents() {
  els.tabLogin.addEventListener('click', () => {
    if (state.authBusy || state.authMode === 'login') return;
    state.authMode = 'login';
    els.authForm.reset();
    hideAlert(els.authError);
    syncAuthModeUi(false);
    els.authEmail.focus();
  });

  els.tabRegister.addEventListener('click', () => {
    if (state.authBusy || state.authMode === 'register') return;
    state.authMode = 'register';
    els.authForm.reset();
    hideAlert(els.authError);
    syncAuthModeUi(false);
    els.authEmail.focus();
  });

  els.authForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.authBusy) return;

    hideAlert(els.authError);
    const email = els.authEmail.value.trim();
    const password = els.authPassword.value;
    const isRegister = state.authMode === 'register';

    state.authBusy = true;
    syncAuthModeUi(true);

    try {
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
      const data = await api(endpoint, { method: 'POST', body: { email, password }, auth: false });

      if (!data || typeof data.token !== 'string' || !data.user) {
        throw new Error('El servidor devolvió una respuesta inesperada.');
      }

      saveSession(data.token, data.user);
      els.authForm.reset();
      state.page = 1;
      state.authMode = 'login';
      showApp();
      showToast(isRegister ? 'Cuenta creada. Sesión iniciada.' : 'Sesión iniciada.');
      await loadSubmissions();
    } catch (error) {
      setAlert(els.authError, error.message || 'No se pudo completar el acceso.');
    } finally {
      state.authBusy = false;
      syncAuthModeUi(false);
    }
  });

  els.logoutButton.addEventListener('click', () => {
    clearSession();
    state.authMode = 'login';
    state.page = 1;
    els.authForm.reset();
    els.submissionForm.reset();
    updateNotesCount();
    hideAlert(els.submissionError);
    clearTable();
    showAuth();
    showToast('Sesión cerrada.');
  });

  els.notes.addEventListener('input', updateNotesCount);

  els.submissionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.submitting) return;

    hideAlert(els.submissionError);

    const formData = new FormData(els.submissionForm);
    const payload = {
      full_name: String(formData.get('full_name') ?? ''),
      category: String(formData.get('category') ?? ''),
      amount: Number(formData.get('amount')),
      notes: String(formData.get('notes') ?? ''),
    };

    state.submitting = true;
    els.submissionSubmit.disabled = true;
    els.submissionSubmit.textContent = 'Enviando...';

    try {
      const data = await api('/api/submissions', { method: 'POST', body: payload });
      if (!state.token) return;

      els.submissionForm.reset();
      updateNotesCount();
      showToast(`Registro creado: ${String(data && data.id ? data.id : '').slice(0, 8)}…`);
      await reloadFromFirstPage();
      els.fullName.focus();
    } catch (error) {
      if (error.status !== 401) {
        setAlert(els.submissionError, error.message || 'No se pudo enviar el registro.');
      }
    } finally {
      state.submitting = false;
      els.submissionSubmit.disabled = false;
      els.submissionSubmit.textContent = 'Enviar registro';
    }
  });

  els.refreshButton.addEventListener('click', () => {
    loadSubmissions();
  });

  els.prevPage.addEventListener('click', () => {
    if (!state.pagination || !state.pagination.has_prev || state.loadingSubmissions) return;
    state.page = Math.max(1, state.page - 1);
    loadSubmissions();
  });

  els.nextPage.addEventListener('click', () => {
    if (!state.pagination || !state.pagination.has_next || state.loadingSubmissions) return;
    state.page += 1;
    loadSubmissions();
  });
}

function init() {
  restoreSession();
  bindEvents();
  updateNotesCount();

  if (state.token && state.user) {
    state.page = 1;
    showApp();
    loadSubmissions();
  } else {
    showAuth();
  }
}

init();
