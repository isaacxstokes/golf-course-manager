import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

// ---------------------------------------------------------------------------
// Talking to the server. Every change carries the X-Requested-With header the server
// requires (CSRF protection); the login cookie is HttpOnly so no script here can read it.
// ---------------------------------------------------------------------------
let onSessionLost = () => {};

async function request(method, url, body) {
  const opts = { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'golf-app' } };
  if (body instanceof Blob) {
    // A file upload: raw bytes, not JSON.
    opts.headers['Content-Type'] = 'application/octet-stream';
    opts.body = body;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw { message: 'Could not reach the server. Check that it is running.' };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/login')) onSessionLost();
    throw { status: res.status, message: (data && data.error) || 'Something went wrong.', ...(data || {}) };
  }
  return data;
}

const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body),
  upload: (url, file) => request('POST', url, file),
  put: (url, body) => request('PUT', url, body),
  del: (url) => request('DELETE', url),
};

const Ctx = createContext(null);
const useApp = () => useContext(Ctx);

function useData(url) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setRows(await api.get(url));
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, [url]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  return { rows, error, reload: load };
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------
function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Message({ kind = 'error', children }) {
  if (!children) return null;
  return (
    <div className={`msg ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

function Field({ field, value, onChange, error, options }) {
  const id = `f-${field.name}`;
  let input;
  if (field.type === 'select') {
    input = (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{field.blank || (field.required === false ? '(none)' : 'Choose…')}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else {
    input = (
      <input
        id={id}
        type={field.type || 'text'}
        value={value}
        step={field.step}
        min={field.min}
        max={field.max}
        maxLength={field.maxLength}
        placeholder={field.placeholder}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <div className={error ? 'field bad' : 'field'}>
      <label htmlFor={id}>
        {field.label}
        {field.required === false && <span className="opt"> (optional)</span>}
      </label>
      {input}
      {field.hint && !error && <small className="hint">{field.hint}</small>}
      {error && <small className="err">{error}</small>}
    </div>
  );
}

// A form in a pop-up. `fields` describe the inputs; `onSubmit(values)` returns a promise and any
// server-side problems (by field) are shown next to the matching input.
function FormModal({ title, fields, initial, onSubmit, onClose, submitLabel = 'Save', onValues, intro }) {
  const { lookups } = useApp();
  const [values, setValues] = useState(() =>
    Object.fromEntries(fields.map((f) => [f.name, initial && initial[f.name] != null ? String(initial[f.name]) : f.default || ''])),
  );
  const [errors, setErrors] = useState({});
  const [top, setTop] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (onValues) onValues(values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setTop('');
    try {
      await onSubmit(values);
    } catch (err) {
      setErrors(err.fields || {});
      setTop(err.message);
      setBusy(false);
    }
  }

  const optionsOf = (f) => (Array.isArray(f.options) ? f.options : (lookups && lookups[f.options]) || []);

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {intro && <p className="intro">{intro}</p>}
        <Message>{top}</Message>
        {fields.map((f) => (
          <Field
            key={f.name}
            field={f}
            value={values[f.name]}
            error={errors[f.name]}
            options={f.type === 'select' ? optionsOf(f) : []}
            onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))}
          />
        ))}
        <div className="actions">
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ConfirmModal({ title, children, confirmLabel = 'Delete', danger = true, onConfirm, onClose, busy }) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="body">{children}</div>
      <div className="actions">
        <button className="ghost" onClick={onClose}>
          Cancel
        </button>
        <button className={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

function BlockedModal({ message, onClose }) {
  return (
    <Modal title="This can't be deleted" onClose={onClose}>
      <div className="body">{message}</div>
      <div className="actions">
        <button className="primary" onClick={onClose}>
          OK
        </button>
      </div>
    </Modal>
  );
}

// Runs the whole delete conversation: ask, then (if the server says other records are affected)
// list those effects and ask again, or show why the delete is refused.
function useDelete(reload) {
  const { toast } = useApp();
  const [dlg, setDlg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function attempt(d, confirmed) {
    setBusy(true);
    try {
      await api.del(d.path + (confirmed ? (d.path.includes('?') ? '&' : '?') + 'confirm=1' : ''));
      setDlg(null);
      toast(`Deleted ${d.label}.`);
      await reload();
    } catch (e) {
      if (e.blocked) setDlg({ type: 'blocked', message: e.message });
      else if (e.needsConfirm) setDlg({ ...d, type: 'effects', effects: e.effects });
      else {
        setDlg(null);
        toast(e.message, 'error');
      }
    }
    setBusy(false);
  }

  const ask = (path, label) => setDlg({ type: 'confirm', path, label });

  const modal = !dlg ? null : dlg.type === 'blocked' ? (
    <BlockedModal message={dlg.message} onClose={() => setDlg(null)} />
  ) : dlg.type === 'effects' ? (
    <ConfirmModal title="Delete and update related records?" busy={busy} onConfirm={() => attempt(dlg, true)} onClose={() => setDlg(null)} confirmLabel="Yes, delete">
      <p>
        Deleting <strong>{dlg.label}</strong> will also:
      </p>
      <ul>
        {dlg.effects.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </ConfirmModal>
  ) : (
    <ConfirmModal title="Delete this record?" busy={busy} onConfirm={() => attempt(dlg, false)} onClose={() => setDlg(null)}>
      <p>
        Delete <strong>{dlg.label}</strong>? This cannot be undone.
      </p>
    </ConfirmModal>
  );
  return { ask, modal };
}

// ---------------------------------------------------------------------------
// A reusable list page: table + add / edit / delete. Used for every entity.
// ---------------------------------------------------------------------------
function CrudTable({ title, intro, rows, columns, fields, createUrl, updateUrl, deleteUrl, rowLabel, addLabel, reload, actions, empty, editable = true, deletable = true, noun, lookupsChanged, onFormValues }) {
  const { canEdit, canDelete, toast, refreshLookups } = useApp();
  const [form, setForm] = useState(null); // { row|null }
  const del = useDelete(async () => {
    await reload();
    if (lookupsChanged !== false) refreshLookups();
  });

  async function save(values) {
    if (form.row) await api.put(updateUrl(form.row), values);
    else await api.post(createUrl, values);
    setForm(null);
    toast(form.row ? `Saved changes to ${rowLabel(form.row)}.` : `Added ${noun}.`);
    await reload();
    if (lookupsChanged !== false) refreshLookups();
  }

  const showActions = (editable && canEdit) || (deletable && canDelete) || actions;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
          {intro && <p className="sub">{intro}</p>}
        </div>
        {canEdit && addLabel && (
          <button className="primary" onClick={() => setForm({ row: null })}>
            + {addLabel}
          </button>
        )}
      </header>

      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted empty">{empty || 'Nothing here yet.'}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={c.align === 'right' ? 'num' : ''}>
                    {c.label}
                  </th>
                ))}
                {showActions && <th className="act-col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id ?? r.holeNumber}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.align === 'right' ? 'num' : ''}>
                      {c.render ? c.render(r) : r[c.key] == null || r[c.key] === '' ? <span className="muted">—</span> : String(r[c.key])}
                    </td>
                  ))}
                  {showActions && (
                    <td className="act-col">
                      <div className="row-actions">
                        {actions && actions(r)}
                        {editable && canEdit && (
                          <button className="link" onClick={() => setForm({ row: r })}>
                            Edit
                          </button>
                        )}
                        {deletable && canDelete && (
                          <button className="link danger-link" onClick={() => del.ask(deleteUrl(r), rowLabel(r))}>
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <FormModal
          title={form.row ? `Edit ${noun}` : `Add ${noun}`}
          fields={typeof fields === 'function' ? fields(form.row) : fields}
          initial={form.row}
          onValues={onFormValues && ((v) => onFormValues(v.roundId || ''))}
          onSubmit={save}
          onClose={() => setForm(null)}
        />
      )}
      {del.modal}
    </section>
  );
}

const money = (n) => (n == null ? '' : `$${Number(n).toFixed(2)}`);

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
function Memberships() {
  const { rows, error, reload } = useData('/api/memberships');
  return (
    <>
      <Message>{error}</Message>
      <CrudTable
        title="Memberships"
        intro="A membership can cover one player or a whole family."
        noun="membership"
        addLabel="Add membership"
        rows={rows}
        reload={reload}
        columns={[
          { key: 'tier', label: 'Type' },
          { key: 'joinDate', label: 'Joined' },
          { key: 'duesPaidThrough', label: 'Dues paid through' },
          { key: 'members', label: 'Members' },
        ]}
        fields={[
          { name: 'tier', label: 'Membership type', type: 'select', options: ['Individual', 'Family', 'Junior'].map((t) => ({ id: t, label: t })) },
          { name: 'joinDate', label: 'Join date', type: 'date' },
          { name: 'duesPaidThrough', label: 'Dues paid through', type: 'date', required: false },
        ]}
        createUrl="/api/memberships"
        updateUrl={(r) => `/api/memberships/${r.id}`}
        deleteUrl={(r) => `/api/memberships/${r.id}`}
        rowLabel={(r) => `the ${r.tier} membership (${r.members || 'no players'})`}
        empty="No memberships yet."
      />
    </>
  );
}

function Players() {
  const { rows, error, reload } = useData('/api/players');
  return (
    <>
      <Message>{error}</Message>
      <CrudTable
        title="Players"
        intro="Members and guests who play rounds."
        noun="player"
        addLabel="Add player"
        rows={rows}
        reload={reload}
        columns={[
          { key: 'name', label: 'Name', render: (r) => `${r.firstName} ${r.lastName}` },
          { key: 'status', label: 'Status' },
          { key: 'duesPaidThrough', label: 'Dues paid through' },
          { key: 'phone', label: 'Phone' },
          { key: 'email', label: 'Email' },
        ]}
        fields={[
          { name: 'firstName', label: 'First name', maxLength: 50 },
          { name: 'lastName', label: 'Last name', maxLength: 50 },
          { name: 'phone', label: 'Phone', type: 'tel', required: false, placeholder: '515-555-0100' },
          { name: 'email', label: 'Email', type: 'email', required: false },
          { name: 'membershipId', label: 'Membership', type: 'select', options: 'memberships', required: false, blank: 'Guest (no membership)' },
        ]}
        createUrl="/api/players"
        updateUrl={(r) => `/api/players/${r.id}`}
        deleteUrl={(r) => `/api/players/${r.id}`}
        rowLabel={(r) => `${r.firstName} ${r.lastName}`}
      />
    </>
  );
}

function Courses() {
  const { rows, error, reload } = useData('/api/courses');
  const [holesOf, setHolesOf] = useState(null);
  if (holesOf) return <Holes course={holesOf} onBack={() => { setHolesOf(null); reload(); }} />;
  return (
    <>
      <Message>{error}</Message>
      <CrudTable
        title="Courses"
        intro="Each course has up to nine holes."
        noun="course"
        addLabel="Add course"
        rows={rows}
        reload={reload}
        columns={[
          { key: 'name', label: 'Course' },
          { key: 'holeCount', label: 'Holes', align: 'right' },
          { key: 'totalPar', label: 'Total par', align: 'right' },
          { key: 'totalYardage', label: 'Yardage', align: 'right' },
          { key: 'roundCount', label: 'Rounds played', align: 'right' },
        ]}
        fields={[{ name: 'name', label: 'Course name', maxLength: 30 }]}
        createUrl="/api/courses"
        updateUrl={(r) => `/api/courses/${r.id}`}
        deleteUrl={(r) => `/api/courses/${r.id}`}
        rowLabel={(r) => `the ${r.name} course`}
        actions={(r) => (
          <button className="link" onClick={() => setHolesOf(r)}>
            Holes
          </button>
        )}
      />
    </>
  );
}

function Holes({ course, onBack }) {
  const base = `/api/courses/${course.id}/holes`;
  const { rows, error, reload } = useData(base);
  const taken = new Set((rows || []).map((h) => h.holeNumber));
  return (
    <>
      <button className="back" onClick={onBack}>
        ← Back to courses
      </button>
      <Message>{error}</Message>
      <CrudTable
        title={`${course.name} course: holes`}
        noun="hole"
        addLabel="Add hole"
        rows={rows}
        reload={reload}
        lookupsChanged={false}
        columns={[
          { key: 'holeNumber', label: 'Hole', align: 'right' },
          { key: 'par', label: 'Par', align: 'right' },
          { key: 'yardage', label: 'Yardage', align: 'right' },
          { key: 'handicapRating', label: 'Handicap rating', align: 'right' },
        ]}
        fields={(row) => [
          ...(row
            ? []
            : [
                {
                  name: 'holeNumber',
                  label: 'Hole number',
                  type: 'select',
                  options: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => !taken.has(n)).map((n) => ({ id: n, label: `Hole ${n}` })),
                },
              ]),
          { name: 'par', label: 'Par', type: 'number', min: 3, max: 5, hint: '3, 4 or 5' },
          { name: 'yardage', label: 'Yardage', type: 'number', min: 1 },
          { name: 'handicapRating', label: 'Handicap rating', type: 'number', min: 1, max: 9, hint: '1 (hardest) to 9 (easiest)' },
        ]}
        createUrl={base}
        updateUrl={(r) => `${base}/${r.holeNumber}`}
        deleteUrl={(r) => `${base}/${r.holeNumber}`}
        rowLabel={(r) => `hole ${r.holeNumber} of the ${course.name} course`}
        empty="This course has no holes yet."
      />
    </>
  );
}

function Rounds() {
  const { rows, error, reload } = useData('/api/rounds');
  const [view, setView] = useState(null);
  const [files, setFiles] = useState(null);
  if (view) return <Scorecards round={view} onBack={() => { setView(null); reload(); }} />;
  if (files) return <Attachments round={files} onBack={() => setFiles(null)} />;
  return (
    <>
      <Message>{error}</Message>
      <CrudTable
        title="Rounds"
        intro="One group playing one course at one time. Open a round to manage its scorecards."
        noun="round"
        addLabel="Add round"
        rows={rows}
        reload={reload}
        columns={[
          { key: 'roundDate', label: 'Date' },
          { key: 'teeTime', label: 'Tee time' },
          { key: 'course', label: 'Course' },
          { key: 'players', label: 'Players' },
          { key: 'tournament', label: 'Tournament match' },
        ]}
        fields={[
          { name: 'roundDate', label: 'Date', type: 'date' },
          { name: 'teeTime', label: 'Tee time', type: 'time', required: false },
          { name: 'courseId', label: 'Course', type: 'select', options: 'courses' },
        ]}
        createUrl="/api/rounds"
        updateUrl={(r) => `/api/rounds/${r.id}`}
        deleteUrl={(r) => `/api/rounds/${r.id}`}
        rowLabel={(r) => `the ${r.roundDate} round on ${r.course}`}
        actions={(r) => (
          <>
            <button className="link" onClick={() => setView(r)}>
              Scorecards
            </button>
            <button className="link" onClick={() => setFiles(r)}>
              Files
            </button>
          </>
        )}
      />
    </>
  );
}

const MAX_UPLOAD = 2 * 1024 * 1024;
const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// Scorecard photos and PDFs for one round. The checks here are only for convenience; the server
// re-checks everything (size, real file type, login, role) and is the one that decides.
function Attachments({ round, onBack }) {
  const base = `/api/rounds/${round.id}/attachments`;
  const { rows, error, reload } = useData(base);
  const { canEdit, toast } = useApp();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function upload(e) {
    e.preventDefault();
    const file = fileRef.current && fileRef.current.files[0];
    if (!file) return setProblem('Choose a file first.');
    if (file.size > MAX_UPLOAD) return setProblem('That file is larger than 2 MB.');
    setBusy(true);
    setProblem('');
    try {
      await api.upload(`${base}?name=${encodeURIComponent(file.name)}`, file);
      fileRef.current.value = '';
      toast('File uploaded.');
      await reload();
    } catch (err) {
      setProblem(err.message);
    }
    setBusy(false);
    return undefined;
  }

  return (
    <>
      <button className="back" onClick={onBack}>
        ← Back to rounds
      </button>
      <Message>{error}</Message>
      <CrudTable
        title={`Files: ${round.roundDate} · ${round.course}`}
        intro="Scorecard photos and PDFs for this round."
        noun="file"
        rows={rows}
        reload={reload}
        lookupsChanged={false}
        editable={false}
        columns={[
          {
            key: 'preview',
            label: 'Preview',
            render: (r) =>
              r.type.startsWith('image/') ? (
                <img className="thumb" src={`${base}/${r.id}?inline=1`} alt={`Preview of ${r.name}`} />
              ) : (
                <span className="muted">PDF</span>
              ),
          },
          { key: 'name', label: 'File', render: (r) => <a href={`${base}/${r.id}`}>{r.name}</a> },
          { key: 'size', label: 'Size', align: 'right', render: (r) => sizeText(r.size) },
          { key: 'uploadedBy', label: 'Uploaded by' },
          { key: 'uploadedAt', label: 'When' },
        ]}
        deleteUrl={(r) => `${base}/${r.id}`}
        rowLabel={(r) => r.name}
        empty="No files attached to this round yet."
      />
      {canEdit && (
        <form className="upload-box" onSubmit={upload}>
          <h2>Attach a file</h2>
          <p className="hint">PNG, JPEG or PDF, up to 2 MB, at most 5 files per round.</p>
          <div className="upload-row">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,application/pdf" aria-label="Choose a file to upload" />
            <button className="primary" disabled={busy}>
              {busy ? 'Uploading…' : 'Upload'}
            </button>
          </div>
          <Message>{problem}</Message>
        </form>
      )}
    </>
  );
}

function Scorecards({ round, onBack }) {
  const base = `/api/rounds/${round.id}/scorecards`;
  const { rows, error, reload } = useData(base);
  const { canEdit, lookups } = useApp();
  const [grid, setGrid] = useState(null);
  const onRound = new Set((rows || []).map((r) => r.playerId));

  if (grid) return <HoleGrid round={round} card={grid} onBack={() => { setGrid(null); reload(); }} />;

  return (
    <>
      <button className="back" onClick={onBack}>
        ← Back to rounds
      </button>
      <Message>{error}</Message>
      <CrudTable
        title={`Scorecards: ${round.roundDate} · ${round.course}`}
        intro="Up to four players per round."
        noun="scorecard"
        addLabel={canEdit && (rows || []).length < 4 ? 'Add player to round' : null}
        rows={rows}
        reload={reload}
        lookupsChanged={false}
        columns={[
          { key: 'player', label: 'Player' },
          { key: 'handicap', label: 'Handicap', align: 'right' },
          { key: 'holesEntered', label: 'Holes scored', align: 'right' },
          { key: 'totalStrokes', label: 'Total strokes', align: 'right' },
          { key: 'totalPutts', label: 'Total putts', align: 'right' },
        ]}
        fields={(row) =>
          row
            ? [{ name: 'handicap', label: `Handicap for ${row.player}`, type: 'number', step: '0.1', min: 0, max: 54, required: false }]
            : [
                {
                  name: 'playerId',
                  label: 'Player',
                  type: 'select',
                  options: ((lookups && lookups.players) || []).filter((p) => !onRound.has(p.id)),
                },
                { name: 'handicap', label: 'Handicap at the time', type: 'number', step: '0.1', min: 0, max: 54, required: false },
              ]
        }
        createUrl={base}
        updateUrl={(r) => `${base}/${r.playerId}`}
        deleteUrl={(r) => `${base}/${r.playerId}`}
        rowLabel={(r) => `${r.player}'s scorecard`}
        actions={(r) => (
          <button className="link" onClick={() => setGrid(r)}>
            Hole scores
          </button>
        )}
        empty="No players on this round yet."
      />
    </>
  );
}

function HoleGrid({ round, card, onBack }) {
  const url = `/api/rounds/${round.id}/scorecards/${card.playerId}/holes`;
  const { canEdit, toast } = useApp();
  const [holes, setHoles] = useState(null);
  const [errors, setErrors] = useState({});
  const [top, setTop] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get(url)
      .then((d) => setHoles(d.holes.map((h) => ({ ...h, strokes: h.strokes ?? '', putts: h.putts ?? '' }))))
      .catch((e) => setTop(e.message));
  }, [url]);

  const set = (n, key, v) => setHoles((hs) => hs.map((h) => (h.holeNumber === n ? { ...h, [key]: v } : h)));

  async function save() {
    setBusy(true);
    setErrors({});
    setTop('');
    try {
      const d = await api.put(url, { holes: holes.map((h) => ({ holeNumber: h.holeNumber, strokes: h.strokes, putts: h.putts })) });
      setHoles(d.holes.map((h) => ({ ...h, strokes: h.strokes ?? '', putts: h.putts ?? '' })));
      toast(`Saved ${card.player}'s scores.`);
    } catch (e) {
      setErrors(e.fields || {});
      setTop(e.message);
    }
    setBusy(false);
  }

  const sum = (key) => (holes || []).reduce((t, h) => t + (Number(h[key]) || 0), 0);
  const par = (holes || []).reduce((t, h) => t + (h.strokes !== '' ? h.par : 0), 0);

  return (
    <section>
      <button className="back" onClick={onBack}>
        ← Back to scorecards
      </button>
      <header className="page-head">
        <div>
          <h1>{card.player}: hole scores</h1>
          <p className="sub">
            {round.roundDate} · {round.course} course. Leave a hole blank to clear it.
          </p>
        </div>
        {canEdit && (
          <button className="primary" onClick={save} disabled={busy || !holes}>
            {busy ? 'Saving…' : 'Save scores'}
          </button>
        )}
      </header>
      <Message>{top}</Message>
      {!holes ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th className="num">Hole</th>
                <th className="num">Par</th>
                <th className="num">Yards</th>
                <th>Strokes</th>
                <th>Putts</th>
              </tr>
            </thead>
            <tbody>
              {holes.map((h) => (
                <tr key={h.holeNumber}>
                  <td className="num">{h.holeNumber}</td>
                  <td className="num">{h.par}</td>
                  <td className="num">{h.yardage}</td>
                  {['strokes', 'putts'].map((k) => (
                    <td key={k} className={errors[`${k}-${h.holeNumber}`] ? 'cell bad' : 'cell'}>
                      <input
                        type="number"
                        min={k === 'strokes' ? 1 : 0}
                        max="20"
                        aria-label={`${k} on hole ${h.holeNumber}`}
                        value={h[k]}
                        disabled={!canEdit}
                        onChange={(e) => set(h.holeNumber, k, e.target.value)}
                      />
                      {errors[`${k}-${h.holeNumber}`] && <small className="err">{errors[`${k}-${h.holeNumber}`]}</small>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan="3" className="num">
                  Totals
                </th>
                <th>
                  {sum('strokes')} <span className="muted">({sum('strokes') - par >= 0 ? '+' : ''}{sum('strokes') - par} to par)</span>
                </th>
                <th>{sum('putts')}</th>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

function Tournaments() {
  const { rows, error, reload } = useData('/api/tournaments');
  const [view, setView] = useState(null);
  if (view) return <Bracket tournament={view} onBack={() => { setView(null); reload(); }} />;
  return (
    <>
      <Message>{error}</Message>
      <CrudTable
        title="Tournaments"
        intro="Open a tournament to build its bracket of matches."
        noun="tournament"
        addLabel="Add tournament"
        rows={rows}
        reload={reload}
        columns={[
          { key: 'name', label: 'Tournament' },
          { key: 'startDate', label: 'Starts' },
          { key: 'endDate', label: 'Ends' },
          { key: 'entryFee', label: 'Entry fee', align: 'right', render: (r) => money(r.entryFee) },
          { key: 'matchCount', label: 'Matches', align: 'right' },
        ]}
        fields={[
          { name: 'name', label: 'Tournament name', maxLength: 100 },
          { name: 'startDate', label: 'Start date', type: 'date' },
          { name: 'endDate', label: 'End date', type: 'date' },
          { name: 'entryFee', label: 'Entry fee ($)', type: 'number', step: '0.01', min: 0 },
        ]}
        createUrl="/api/tournaments"
        updateUrl={(r) => `/api/tournaments/${r.id}`}
        deleteUrl={(r) => `/api/tournaments/${r.id}`}
        rowLabel={(r) => r.name}
        actions={(r) => (
          <button className="link" onClick={() => setView(r)}>
            Bracket
          </button>
        )}
      />
    </>
  );
}

function Bracket({ tournament, onBack }) {
  const base = `/api/tournaments/${tournament.id}/matches`;
  const { rows, error, reload } = useData(base);
  const { lookups } = useApp();
  const [roundId, setRoundId] = useState('');
  const [players, setPlayers] = useState([]);

  // The winner must be one of the players in the chosen round, so load that round's players.
  useEffect(() => {
    if (!roundId) return setPlayers([]);
    api
      .get(`/api/rounds/${roundId}/scorecards`)
      .then((cards) => setPlayers(cards.map((c) => ({ id: c.playerId, label: c.player }))))
      .catch(() => setPlayers([]));
  }, [roundId]);

  return (
    <>
      <button className="back" onClick={onBack}>
        ← Back to tournaments
      </button>
      <Message>{error}</Message>
      <CrudTable
        title={`${tournament.name}: bracket`}
        intro="Each match is one round. Choose which match the winner advances to."
        noun="match"
        addLabel="Add match"
        rows={rows}
        reload={reload}
        lookupsChanged={false}
        columns={[
          { key: 'label', label: 'Match' },
          { key: 'roundLabel', label: 'Round played' },
          { key: 'players', label: 'Players (total strokes)' },
          { key: 'winner', label: 'Winner' },
          { key: 'nextMatch', label: 'Advances to' },
        ]}
        fields={(row) => {
          return [
            { name: 'bracketRound', label: 'Bracket round', maxLength: 30, placeholder: 'Quarterfinal, Semifinal, Final…' },
            { name: 'roundId', label: 'Round played', type: 'select', options: (lookups && lookups.rounds) || [], required: false, blank: '(not scheduled yet)' },
            {
              name: 'nextMatchId',
              label: 'Winner advances to',
              type: 'select',
              required: false,
              blank: '(nothing: this is the last match)',
              options: (rows || []).filter((m) => !row || m.id !== row.id).map((m) => ({ id: m.id, label: m.label })),
            },
            { name: 'winnerPlayerId', label: 'Winner', type: 'select', required: false, blank: '(not decided yet)', options: players },
          ];
        }}
        createUrl={base}
        updateUrl={(r) => `/api/matches/${r.id}`}
        deleteUrl={(r) => `/api/matches/${r.id}`}
        rowLabel={(r) => `the ${r.label} match`}
        empty="No matches in this bracket yet."
        onFormValues={setRoundId}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
function signed(n) {
  if (n == null) return '';
  const v = Number(n);
  return v === 0 ? 'E' : v > 0 ? `+${v}` : `${v}`;
}

function Reports() {
  const { lookups } = useApp();
  const range = (lookups && lookups.roundDates) || {};
  const [which, setWhich] = useState('round-history');
  const [p, setP] = useState({ playerId: '', courseId: '', from: '', to: '', minRounds: '2', tournamentId: '' });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setP((s) => ({ ...s, from: s.from || range.min || '', to: s.to || range.max || '' }));
  }, [range.min, range.max]);

  const reports = {
    'round-history': { label: 'Player Round History', blurb: 'Every round one player has played, with strokes, putts and score to par.' },
    'course-leaderboard': { label: 'Course Leaderboard', blurb: 'Average score per player on one course over a date range, for players with enough rounds.' },
    'tournament-standings': { label: 'Tournament Standings', blurb: 'Every bracket match in one tournament: who played, the stroke totals, the winner, and where they advance.' },
  };

  function query() {
    const q = new URLSearchParams();
    if (which === 'round-history') q.set('playerId', p.playerId);
    if (which === 'course-leaderboard') {
      q.set('courseId', p.courseId);
      q.set('from', p.from);
      q.set('to', p.to);
      q.set('minRounds', p.minRounds);
    }
    if (which === 'tournament-standings') q.set('tournamentId', p.tournamentId);
    return q.toString();
  }

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setResult(await api.get(`/api/reports/${which}?${query()}`));
    } catch (err) {
      setResult(null);
      setError(err.fields ? Object.values(err.fields).join(' ') : err.message);
    }
    setBusy(false);
  }

  const set = (k) => (v) => setP((s) => ({ ...s, [k]: v }));
  const choose = (k, label, opts, blank) => (
    <Field field={{ name: k, label, type: 'select', blank }} value={p[k]} onChange={set(k)} options={opts || []} />
  );

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Reports</h1>
          <p className="sub">Each report is calculated by the database from the live data.</p>
        </div>
      </header>
      <div className="tabs" role="tablist">
        {Object.entries(reports).map(([k, r]) => (
          <button
            key={k}
            role="tab"
            aria-selected={which === k}
            className={which === k ? 'tab on' : 'tab'}
            onClick={() => {
              setWhich(k);
              setResult(null);
              setError('');
            }}
          >
            {r.label}
          </button>
        ))}
      </div>
      <p className="sub">{reports[which].blurb}</p>
      <form className="report-form" onSubmit={run}>
        {which === 'round-history' && choose('playerId', 'Player', lookups && lookups.players, 'Choose a player…')}
        {which === 'course-leaderboard' && (
          <>
            {choose('courseId', 'Course', lookups && lookups.courses, 'Choose a course…')}
            <Field field={{ name: 'from', label: 'From', type: 'date' }} value={p.from} onChange={set('from')} options={[]} />
            <Field field={{ name: 'to', label: 'To', type: 'date' }} value={p.to} onChange={set('to')} options={[]} />
            <Field field={{ name: 'minRounds', label: 'Minimum rounds', type: 'number', min: 1 }} value={p.minRounds} onChange={set('minRounds')} options={[]} />
          </>
        )}
        {which === 'tournament-standings' && choose('tournamentId', 'Tournament', lookups && lookups.tournaments, 'Choose a tournament…')}
        <button className="primary" disabled={busy}>
          {busy ? 'Running…' : 'Run report'}
        </button>
      </form>
      <Message>{error}</Message>
      {result && (
        <div className="report">
          <h2>{result.title}</h2>
          <p className="sub">{result.subtitle}</p>
          <p className="params">
            {result.parameters.map((x) => (
              <span key={x.label} className="chip">
                {x.label}: <strong>{x.value}</strong>
              </span>
            ))}
          </p>
          {result.rows.length === 0 ? (
            <p className="muted empty">No rows match these choices.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {result.columns.map((c) => (
                      <th key={c.key} className={c.align === 'right' ? 'num' : ''}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r, i) => (
                    <tr key={i}>
                      {result.columns.map((c) => (
                        <td key={c.key} className={c.align === 'right' ? 'num' : ''}>
                          {c.format === 'signed' ? signed(r[c.key]) : r[c.key] === '' || r[c.key] == null ? <span className="muted">—</span> : String(r[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Login and the app shell
// ---------------------------------------------------------------------------
function Login({ onLogin }) {
  const [u, setU] = useState('');
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onLogin(await api.post('/api/auth/login', { username: u, password: pw }));
    } catch (err) {
      setError(err.message);
      setPw('');
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form onSubmit={submit} className="card">
        <h1>⛳ Golf Course Manager</h1>
        <p className="sub">Please log in to continue.</p>
        <Message>{error}</Message>
        <div className="field">
          <label htmlFor="u">Username</label>
          <input id="u" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" autoFocus maxLength={50} />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" maxLength={200} />
        </div>
        <button className="primary wide-btn" disabled={busy || !u || !pw}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </main>
  );
}

const PAGES = [
  { id: 'memberships', label: 'Memberships', el: Memberships },
  { id: 'players', label: 'Players', el: Players },
  { id: 'courses', label: 'Courses & holes', el: Courses },
  { id: 'rounds', label: 'Rounds & scores', el: Rounds },
  { id: 'tournaments', label: 'Tournaments', el: Tournaments },
  { id: 'reports', label: 'Reports', el: Reports },
];

function Shell({ user, onLogout }) {
  const [page, setPage] = useState(() => {
    const h = window.location.hash.slice(1);
    return PAGES.some((p) => p.id === h) ? h : 'reports';
  });
  const [lookups, setLookups] = useState(null);
  const [toasts, setToasts] = useState([]);

  const refreshLookups = useCallback(() => api.get('/api/lookups').then(setLookups).catch(() => {}), []);
  useEffect(() => {
    refreshLookups();
  }, [refreshLookups]);

  const toast = useCallback((text, kind = 'ok') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const go = (id) => {
    window.location.hash = id;
    setPage(id);
  };

  const ctx = {
    lookups,
    refreshLookups,
    toast,
    canEdit: user.role === 'staff' || user.role === 'admin',
    canDelete: user.role === 'admin',
  };
  const Page = PAGES.find((p) => p.id === page).el;

  return (
    <Ctx.Provider value={ctx}>
      <div className="shell">
        <aside>
          <div className="brand">⛳ Golf Course Manager</div>
          <nav>
            {PAGES.map((p) => (
              <button key={p.id} className={p.id === page ? 'nav on' : 'nav'} onClick={() => go(p.id)}>
                {p.label}
              </button>
            ))}
          </nav>
          <div className="who">
            <div>
              Signed in as <strong>{user.username}</strong>
            </div>
            <div className="role">{user.role}</div>
            <button className="ghost small" onClick={onLogout}>
              Log out
            </button>
          </div>
        </aside>
        <main key={page}>{lookups ? <Page /> : <p className="muted">Loading…</p>}</main>
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      </div>
    </Ctx.Provider>
  );
}

function App() {
  const [user, setUser] = useState(undefined);

  useEffect(() => {
    onSessionLost = () => setUser(null);
    api
      .get('/api/auth/me')
      .then(setUser)
      .catch(() => setUser(null));
  }, []);

  async function logout() {
    try {
      await api.post('/api/auth/logout', {});
    } catch {
      /* ignore */
    }
    setUser(null);
  }

  if (user === undefined) return <p className="muted center">Loading…</p>;
  if (!user) return <Login onLogin={setUser} />;
  return <Shell user={user} onLogout={logout} />;
}

createRoot(document.getElementById('root')).render(<App />);
