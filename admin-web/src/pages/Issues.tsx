import { useEffect, useState } from 'react';
import { get, patch, post, ApiRequestError } from '../lib/api';
import type { ClientErrorRow, IssueSummary } from '../lib/types';
import { dateTime, titleCase } from '../lib/format';
import StatusBadge from '../components/StatusBadge';
import Pagination from '../components/Pagination';
import Modal from '../components/Modal';
import { useToast } from '../components/Toast';

type Status = '' | 'open' | 'resolved' | 'ignored';
type Source = '' | 'rider_app' | 'admin_web';

export default function Issues() {
  const toast = useToast();
  const [rows, setRows] = useState<ClientErrorRow[]>([]);
  const [summary, setSummary] = useState<IssueSummary | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [status, setStatus] = useState<Status>('');
  const [source, setSource] = useState<Source>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ClientErrorRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  const load = () => {
    setLoading(true);
    get<ClientErrorRow[]>('/admin/issues', {
      page, limit: 30, status: status || undefined, source: source || undefined, search: search || undefined,
    })
      .then((r) => { setRows(r.data); setPages(r.meta?.pages || 1); })
      .catch((e) => toast('error', e instanceof ApiRequestError ? e.message : 'Could not load issues'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [page, status, source, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    get<IssueSummary>('/admin/issues/summary')
      .then((r) => setSummary(r.data))
      .catch(() => { /* the badge/summary is optional; the list still works */ });
  }, [tick]);

  const update = async (row: ClientErrorRow, next: ClientErrorRow['status']) => {
    setBusy(true);
    try {
      const saved = await patch<ClientErrorRow>(`/admin/issues/${row.id}`, { status: next });
      setSelected(saved.data);
      setRows((items) => items.map((item) => (item.id === row.id ? saved.data : item)));
      setTick((n) => n + 1);
      toast('success', `Issue marked ${next}`);
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Could not update the issue');
    } finally { setBusy(false); }
  };

  const markSeen = async () => {
    setBusy(true);
    try {
      const result = await post<{ count: number }>('/admin/issues/mark-seen');
      toast('success', result.data.count ? `${result.data.count} issue${result.data.count === 1 ? '' : 's'} marked seen` : 'Nothing new to mark');
      window.dispatchEvent(new Event('routify:issues-seen'));
      setTick((n) => n + 1);
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Could not mark issues seen');
    } finally { setBusy(false); }
  };

  return (
    <section className="module-view">
      <div className="module-heading">
        <div>
          <p className="eyebrow">Quality</p>
          <h1>Issues</h1>
          <p className="heading-copy">Crash and bug reports from the rider app and this console, grouped by fingerprint.</p>
        </div>
        <button className="primary-action" disabled={busy || !summary?.newSinceLastSeen} onClick={markSeen}>
          {summary?.newSinceLastSeen ? `Mark ${summary.newSinceLastSeen} new as seen` : 'All caught up'}
        </button>
      </div>

      <div className="issue-summary">
        <div className="metric-card"><div className="metric-icon amber">!</div><div><p>Open issues</p><strong>{summary?.open ?? '—'}</strong></div></div>
        <div className="metric-card"><div className="metric-icon blue">●</div><div><p>New since last seen</p><strong>{summary?.newSinceLastSeen ?? '—'}</strong></div></div>
        <div className="metric-card"><div className="metric-icon green">↻</div><div><p>Reported in the last 24h</p><strong>{summary?.last24h ?? '—'}</strong></div></div>
      </div>

      <form className="filter-row" onSubmit={(e) => { e.preventDefault(); setPage(1); setTick((n) => n + 1); }}>
        <select className="input issue-filter" value={status} onChange={(e) => { setStatus(e.target.value as Status); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="ignored">Ignored</option>
        </select>
        <select className="input issue-filter" value={source} onChange={(e) => { setSource(e.target.value as Source); setPage(1); }}>
          <option value="">Both apps</option>
          <option value="rider_app">Rider app</option>
          <option value="admin_web">Admin console</option>
        </select>
        <input className="input table-search" placeholder="Search message, screen, version…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="text-button" type="submit">Search</button>
      </form>

      <div className="panel module-table">
        {loading ? <div className="loading-state">Loading…</div> : rows.length === 0 ? <div className="module-empty-copy">No issues match these filters.</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Last seen</th><th>Source</th><th>Issue</th><th>Rider</th><th>Reports</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{dateTime(row.lastSeenAt)}</td>
                    <td>{row.source === 'rider_app' ? 'Rider app' : 'Admin console'}</td>
                    <td>
                      <div className="issue-message">{row.message}</div>
                      <small className="muted-small">{row.screen || 'Unknown screen'} · {titleCase(row.kind)}</small>
                    </td>
                    <td>{row.riderName || '—'}</td>
                    <td>{row.count}</td>
                    <td><StatusBadge value={row.status} /></td>
                    <td><button className="text-button" onClick={() => setSelected(row)}>View</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pages={pages} onChange={setPage} />
      </div>

      {selected && (
        <Modal title="Issue" onClose={() => setSelected(null)}>
          <div className="issue-detail-head">
            <StatusBadge value={selected.status} />
            <span className="muted-small">{selected.source === 'rider_app' ? 'Rider app' : 'Admin console'} · {titleCase(selected.kind)}</span>
          </div>
          <p className="issue-detail-message">{selected.message}</p>
          {selected.stackTop ? <pre className="issue-stack">{selected.stackTop}</pre> : null}
          <dl className="issue-meta">
            <div><dt>Screen</dt><dd>{selected.screen || '—'}</dd></div>
            <div><dt>Rider</dt><dd>{selected.riderName || '—'}</dd></div>
            <div><dt>App version</dt><dd>{selected.appVersion || '—'}</dd></div>
            <div><dt>Platform</dt><dd>{[selected.platform, selected.osVersion].filter(Boolean).join(' ') || '—'}</dd></div>
            <div><dt>Update</dt><dd>{selected.updateId || '—'}</dd></div>
            <div><dt>Reports</dt><dd>{selected.count}</dd></div>
            <div><dt>First seen</dt><dd>{dateTime(selected.firstSeenAt)}</dd></div>
            <div><dt>Last seen</dt><dd>{dateTime(selected.lastSeenAt)}</dd></div>
          </dl>
          <div className="issue-actions">
            {selected.status !== 'resolved' && <button className="primary-action" disabled={busy} onClick={() => update(selected, 'resolved')}>Resolve</button>}
            {selected.status !== 'open' && <button className="text-button" disabled={busy} onClick={() => update(selected, 'open')}>Reopen</button>}
            {selected.status !== 'ignored' && <button className="text-button" disabled={busy} onClick={() => update(selected, 'ignored')}>Ignore</button>}
          </div>
        </Modal>
      )}
    </section>
  );
}
