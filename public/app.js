const STORAGE_AUTH_KEY = 'digimenu_superadmin_auth';

const VIEW_META = {
  overview: {
    title: 'Overview & Enterprise Health',
    subtitle: 'Monitor services, stores, and live activity across your enterprise.',
  },
  assign: {
    title: 'Assign New Store Owner',
    subtitle: 'Provision a new store with full admin features and owner login credentials.',
  },
  stores: {
    title: 'Stores & Accounts Directory',
    subtitle: 'Search, manage, suspend/activate stores, and update owner credentials.',
  },
  financials: {
    title: 'Enterprise Financials',
    subtitle: 'Daily, weekly, and monthly revenue, GST tax, store rankings & item performance.',
  },
  database: {
    title: 'Database & Developer Tools',
    subtitle: 'Inspect Neon PostgreSQL counts, export JSON snapshots, or run SELECT queries.',
  },
};

const state = {
  auth: null,
  stores: [],
  owners: [],
  services: null,
  overview: null,
  dbHealth: null,
  financials: null,
  finPeriod: 'monthly',
  finStoreId: 'all',
  finTrendExpanded: false,
  storeSearch: '',
  ownerSearch: '',
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugifyPreview(text) {
  return (
    String(text || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'new-store'
  );
}

function fmtMoney(n) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(n || 0));
}

function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.borderLeftColor = isError ? 'var(--red)' : 'var(--orange)';
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 3500);
}

async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (state.auth?.type === 'dev_key') {
    headers['x-dev-key'] = state.auth.value;
  } else if (state.auth?.type === 'jwt') {
    headers['Authorization'] = `Bearer ${state.auth.value}`;
  }

  const res = await fetch(path, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    throw new Error(body.message || `Request failed (${res.status})`);
  }
  return body;
}

function switchView(viewName) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.remove('hidden');

  const meta = VIEW_META[viewName] || VIEW_META.overview;
  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;
}

// ---------- Auth Gate ----------
function saveAuth(authObj) {
  state.auth = authObj;
  localStorage.setItem(STORAGE_AUTH_KEY, JSON.stringify(authObj));
}

function clearAuth() {
  state.auth = null;
  localStorage.removeItem(STORAGE_AUTH_KEY);
}

function showAuthError(msg) {
  const box = document.getElementById('auth-error');
  if (!msg) {
    box.classList.add('hidden');
    box.textContent = '';
    return;
  }
  box.textContent = msg;
  box.classList.remove('hidden');
}

async function unlockAndBoot() {
  const me = await api('/api/superadmin/auth/me');
  document.getElementById('identity-pill').textContent =
    me.data.authType === 'dev_key' ? '🔑 Developer Key Active' : `⚡ ${me.data.email}`;
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  await refreshAll();
}

// ---------- Rendering ----------
function renderServices() {
  const grid = document.getElementById('services-grid');
  const pill = document.getElementById('overall-health-pill');
  const s = state.services;
  if (!s) {
    grid.innerHTML = '';
    return;
  }

  const dbCheckStatus = state.dbHealth?.overallStatus;
  const dbDegraded = dbCheckStatus === 'DEGRADED';
  const dbUnhealthy = dbCheckStatus === 'UNHEALTHY';
  const allOk = s.superadmin?.online && s.database?.online && s.backend?.online && s.frontend?.online;

  if (!allOk || dbUnhealthy) {
    pill.className = 'badge badge-red';
    pill.textContent = 'Attention Needed';
  } else if (dbDegraded) {
    pill.className = 'badge badge-orange';
    pill.textContent = 'DB Warnings';
  } else {
    pill.className = 'badge badge-green';
    pill.textContent = 'All Systems Online';
  }

  const dbSummarySub = state.dbHealth?.summary
    ? `${state.dbHealth.warmPingMs ?? s.database?.latencyMs ?? 0} ms warm · ${state.dbHealth.summary.passed}/${state.dbHealth.summary.totalChecks} checks`
    : `${s.database?.latencyMs ?? 0} ms response`;

  const cards = [
    {
      title: 'SuperAdmin Console',
      online: s.superadmin?.online,
      val: s.superadmin?.online ? 'Online' : 'Offline',
      sub: `Port ${s.superadmin?.port || 5001}`,
    },
    {
      title: 'Neon PostgreSQL DB',
      online: s.database?.online && !dbUnhealthy,
      warn: dbDegraded,
      val: !s.database?.online ? 'Error' : dbCheckStatus || 'Connected',
      sub: s.database?.online ? dbSummarySub : s.database?.error || 'Unreachable',
    },
    {
      title: 'Restaurant API (:5000)',
      online: s.backend?.online,
      val: s.backend?.online ? 'Online' : 'Offline',
      sub: s.backend?.online ? `${s.backend.latencyMs} ms response` : s.backend?.url,
    },
    {
      title: 'Web App UI (:3000)',
      online: s.frontend?.online,
      val: s.frontend?.online ? 'Online' : 'Offline',
      sub: s.frontend?.online ? `${s.frontend.latencyMs} ms response` : s.frontend?.url,
    },
  ];

  grid.innerHTML = cards
    .map((c) => {
      const cardCls = !c.online ? 'err-card' : c.warn ? 'warn-card' : 'ok-card';
      const badgeCls = !c.online ? 'badge-red' : c.warn ? 'badge-orange' : 'badge-green';
      const badgeLabel = !c.online ? 'DOWN' : c.warn ? 'WARN' : 'OK';
      return `
    <div class="stat-card ${cardCls}">
      <div class="stat-top">
        <span>${esc(c.title)}</span>
        <span class="badge ${badgeCls}">${badgeLabel}</span>
      </div>
      <div class="stat-val">${esc(c.val)}</div>
      <div class="stat-sub">${esc(c.sub)}</div>
    </div>`;
    })
    .join('');
}

function renderKPIs() {
  const grid = document.getElementById('kpi-grid');
  const ov = state.overview;
  if (!ov) {
    grid.innerHTML = '';
    return;
  }

  const cards = [
    {
      label: 'Enterprise Stores',
      val: ov.enterpriseSummary?.totalStores ?? 0,
      sub: `${ov.enterpriseSummary?.activeStores ?? 0} active · ${ov.enterpriseSummary?.suspendedStores ?? 0} suspended`,
    },
    {
      label: 'Store Owners & Staff',
      val: (ov.accountsByRole?.admin ?? 0) + (ov.accountsByRole?.staff ?? 0),
      sub: `${ov.accountsByRole?.superadmin ?? 0} superadmin(s)`,
    },
    {
      label: 'Total Orders',
      val: ov.orderSummary?.total ?? 0,
      sub: `${ov.orderSummary?.paidCount ?? 0} paid · ${ov.orderSummary?.pendingPaymentCount ?? 0} pending`,
    },
    {
      label: 'Enterprise Revenue',
      val: fmtMoney(ov.orderSummary?.totalRevenueAllTime ?? 0),
      sub: `${ov.tableSummary?.occupied ?? 0} of ${ov.tableSummary?.total ?? 0} tables occupied`,
    },
  ];

  grid.innerHTML = cards
    .map(
      (c) => `
    <div class="stat-card">
      <div class="stat-top"><span>${esc(c.label)}</span></div>
      <div class="stat-val">${esc(c.val)}</div>
      <div class="stat-sub">${esc(c.sub)}</div>
    </div>`
    )
    .join('');
}

function renderOverviewStoresTable() {
  const tbody = document.getElementById('overview-stores-body');
  const list = state.overview?.perStoreMetrics || [];
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" class="muted">No stores found.</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map(
      (st) => `
    <tr>
      <td><strong>${esc(st.name)}</strong></td>
      <td><code>/${esc(st.slug)}</code></td>
      <td><span class="badge">${esc(st.plan)}</span></td>
      <td><span class="badge ${st.isActive ? 'badge-green' : 'badge-red'}">${st.isActive ? 'Active' : 'Suspended'}</span></td>
      <td>${st.ownersCount}</td>
      <td>${st.menuItemsCount}</td>
      <td>${st.tablesCount}</td>
      <td>${st.activeOrders}</td>
      <td><strong>${fmtMoney(st.revenue)}</strong></td>
      <td>
        <button class="btn btn-sm ${st.isActive ? 'btn-outline-danger' : 'btn-soft-orange'}" data-toggle-store="${esc(st.id)}" data-active="${st.isActive}" type="button">
          ${st.isActive ? 'Suspend' : 'Activate'}
        </button>
      </td>
    </tr>`
    )
    .join('');
}

function renderStoresAndOwners() {
  const select = document.getElementById('existing-store-select');
  select.innerHTML = state.stores
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (/${esc(s.slug)})</option>`)
    .join('');

  const storeQuery = state.storeSearch.trim().toLowerCase();
  const filteredStores = state.stores.filter(
    (s) =>
      !storeQuery ||
      s.name.toLowerCase().includes(storeQuery) ||
      s.slug.toLowerCase().includes(storeQuery)
  );

  document.getElementById('stores-count-badge').textContent = `${filteredStores.length} store(s)`;
  const listEl = document.getElementById('stores-list');

  if (filteredStores.length === 0) {
    listEl.innerHTML = '<p class="muted">No matching stores found.</p>';
  } else {
    listEl.innerHTML = filteredStores
      .map((s) => {
        const ownersText = (s.owners || []).map((o) => o.email).join(', ') || 'No owner assigned';
        const customerUrl = s.isDefault ? 'http://localhost:3000/1' : `http://localhost:3000/s/${s.slug}/1`;
        return `
        <div class="store-card">
          <div>
            <div class="store-card-top">
              <div>
                <strong>${esc(s.name)}</strong>
                <div class="mt-4" style="display:flex;gap:6px;flex-wrap:wrap;">
                  <code>/${esc(s.slug)}</code>
                  <span class="badge ${s.isActive ? 'badge-green' : 'badge-red'}">${s.isActive ? 'Active' : 'Suspended'}</span>
                  ${s.isDefault ? '<span class="badge badge-blue">Flagship</span>' : ''}
                </div>
              </div>
              <span class="badge">${esc(s.plan)}</span>
            </div>
            <p class="muted small mt-12"><strong>Owners:</strong> ${esc(ownersText)}</p>
            <p class="muted small">Menu: ${s.counts?.menuItems ?? 0} · Tables: ${s.counts?.tables ?? 0} · Orders: ${s.counts?.orders ?? 0} · Revenue: <strong>${fmtMoney(s.metrics?.paidRevenue ?? 0)}</strong></p>
          </div>
          <div class="store-actions">
            <a class="btn btn-sm btn-soft-orange" href="${esc(customerUrl)}" target="_blank" rel="noreferrer" style="text-decoration:none;">Open Menu ↗</a>
            <button class="btn btn-sm btn-outline" data-toggle-store="${esc(s.id)}" data-active="${s.isActive}" type="button">
              ${s.isActive ? 'Suspend' : 'Activate'}
            </button>
            ${!s.isDefault ? `<button class="btn btn-sm btn-outline-danger" data-delete-store="${esc(s.id)}" data-name="${esc(s.name)}" type="button">Delete</button>` : ''}
          </div>
        </div>`;
      })
      .join('');
  }

  const ownerQuery = state.ownerSearch.trim().toLowerCase();
  const filteredOwners = state.owners.filter(
    (o) =>
      !ownerQuery ||
      o.name.toLowerCase().includes(ownerQuery) ||
      o.email.toLowerCase().includes(ownerQuery)
  );

  document.getElementById('owners-count-badge').textContent = `${filteredOwners.length} account(s)`;
  const ownersBody = document.getElementById('owners-table-body');
  if (filteredOwners.length === 0) {
    ownersBody.innerHTML = '<tr><td colspan="6" class="muted">No matching accounts found.</td></tr>';
  } else {
    ownersBody.innerHTML = filteredOwners
      .map((o) => {
        const roleClass = o.role === 'superadmin' ? 'badge-orange' : o.role === 'admin' ? 'badge-blue' : '';
        const storeLabel = o.store ? `${o.store.name} (/${o.store.slug})` : 'Global (SuperAdmin)';
        const storeActive = o.store
          ? o.store.isActive
            ? '<span class="badge badge-green">Active</span>'
            : '<span class="badge badge-red">Suspended</span>'
          : '—';
        return `
        <tr>
          <td><strong>${esc(o.name)}</strong></td>
          <td><code>${esc(o.email)}</code></td>
          <td><span class="badge ${roleClass}">${esc(o.role)}</span></td>
          <td>${esc(storeLabel)}</td>
          <td>${storeActive}</td>
          <td>
            <div class="store-actions">
              <button class="btn btn-sm btn-outline" data-reset-pass="${esc(o.id)}" data-email="${esc(o.email)}" type="button">Reset Password</button>
              <button class="btn btn-sm btn-outline-danger" data-delete-owner="${esc(o.id)}" data-email="${esc(o.email)}" type="button">Delete</button>
            </div>
          </td>
        </tr>`;
      })
      .join('');
  }
}

function fmtDuration(seconds) {
  const s = Number(seconds || 0);
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m ${s % 60}s`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function renderDbHealthCheckup() {
  const h = state.dbHealth;
  const metaEl = document.getElementById('db-engine-meta');
  const badgeEl = document.getElementById('db-overall-badge');
  const telemetryEl = document.getElementById('db-telemetry-grid');
  const summaryEl = document.getElementById('db-checks-summary');
  const checksBody = document.getElementById('db-checks-body');
  const tablesBody = document.getElementById('db-tables-body');

  if (!h) {
    metaEl.textContent = 'No health checkup data loaded yet.';
    badgeEl.className = 'badge badge-orange';
    badgeEl.textContent = 'Pending';
    telemetryEl.innerHTML = '';
    checksBody.innerHTML = '';
    tablesBody.innerHTML = '';
    return;
  }

  const srv = h.serverInfo || {};
  const conn = h.connections || {};
  const probe = h.writeProbe || {};
  const sum = h.summary || {};

  const statusBadgeMap = {
    HEALTHY: 'badge-green',
    DEGRADED: 'badge-orange',
    UNHEALTHY: 'badge-red',
  };
  badgeEl.className = `badge ${statusBadgeMap[h.overallStatus] || 'badge-orange'}`;
  badgeEl.textContent = `${h.overallStatus || 'UNKNOWN'} (${sum.passed ?? 0}/${sum.totalChecks ?? 0} passed)`;

  const checkedTime = h.checkedAt ? new Date(h.checkedAt).toLocaleTimeString() : '—';
  const uptimeStr = srv.uptimeSeconds != null ? fmtDuration(srv.uptimeSeconds) : '—';
  metaEl.textContent = `${srv.pgVersionShort || 'PostgreSQL'} · DB "${srv.databaseName || 'neondb'}" (${srv.dbUser || 'user'}) · Uptime ${uptimeStr} · Checked ${checkedTime} (${h.totalCheckupMs ?? 0} ms)`;

  summaryEl.textContent = `${sum.passed ?? 0} passed · ${sum.warnings ?? 0} warning(s) · ${sum.failed ?? 0} failed`;

  const telemetryCards = [
    {
      label: 'Round-Trip Latency',
      cls: h.warmPingMs < 600 ? 'ok-card' : 'warn-card',
      badgeCls: h.warmPingMs < 600 ? 'badge-green' : 'badge-orange',
      badge: h.warmPingMs < 600 ? 'FAST' : 'SLOW',
      val: `${h.warmPingMs ?? h.latencyMs ?? 0} ms`,
      sub: `Initial ping: ${h.initialPingMs ?? h.latencyMs ?? 0} ms · Total run: ${h.totalCheckupMs ?? 0} ms`,
    },
    {
      label: 'Write & Rollback Probe',
      cls: probe.ok ? 'ok-card' : 'err-card',
      badgeCls: probe.ok ? 'badge-green' : 'badge-red',
      badge: probe.ok ? 'PASS' : 'FAIL',
      val: probe.ok ? 'Verified' : 'Failed',
      sub: `${probe.durationMs ?? 0} ms · ${probe.detail || 'No probe detail'}`,
    },
    {
      label: 'Database Storage',
      cls: '',
      badgeCls: 'badge-blue',
      badge: srv.pgVersionShort || 'PG',
      val: srv.sizePretty || '—',
      sub: `${(h.tables || []).length} user tables · ${Object.values(h.counts || {}).reduce((a, b) => a + Number(b || 0), 0)} total rows`,
    },
    {
      label: 'Connections & Locks',
      cls: (conn.waitingLocks || 0) > 0 ? 'err-card' : 'ok-card',
      badgeCls: (conn.waitingLocks || 0) > 0 ? 'badge-red' : 'badge-green',
      badge: `${conn.waitingLocks ?? 0} LOCKS`,
      val: `${conn.total ?? 0}/${conn.maxConnections ?? '?'}`,
      sub: `${conn.active ?? 0} active · ${conn.idle ?? 0} idle · ${conn.utilizationPct ?? 0}% pool used`,
    },
  ];

  telemetryEl.innerHTML = telemetryCards
    .map(
      (c) => `
    <div class="stat-card ${c.cls}">
      <div class="stat-top">
        <span>${esc(c.label)}</span>
        <span class="badge ${c.badgeCls}">${esc(c.badge)}</span>
      </div>
      <div class="stat-val">${esc(c.val)}</div>
      <div class="stat-sub">${esc(c.sub)}</div>
    </div>`
    )
    .join('');

  const checks = h.checks || [];
  if (checks.length === 0) {
    checksBody.innerHTML = '<tr><td colspan="6" class="muted">No diagnostic checks returned.</td></tr>';
  } else {
    checksBody.innerHTML = checks
      .map((ch) => {
        const cls = ch.status === 'pass' ? 'badge-green' : ch.status === 'warn' ? 'badge-orange' : 'badge-red';
        const fixBtn = ch.fixAction
          ? `<button class="btn btn-sm btn-soft-orange" data-db-fix="${esc(ch.fixAction)}" type="button">${esc(ch.fixLabel || 'Auto-Fix')}</button>`
          : '<span class="muted small">—</span>';
        return `
        <tr>
          <td><span class="badge">${esc(ch.category)}</span></td>
          <td><strong>${esc(ch.name)}</strong></td>
          <td><span class="badge ${cls}">${esc(ch.status.toUpperCase())}</span></td>
          <td><code>${esc(ch.metric)}</code></td>
          <td class="small">${esc(ch.detail)}</td>
          <td>${fixBtn}</td>
        </tr>`;
      })
      .join('');
  }

  const tables = h.tables || [];
  if (tables.length === 0) {
    tablesBody.innerHTML = '<tr><td colspan="7" class="muted">No pg_stat_user_tables rows returned.</td></tr>';
  } else {
    tablesBody.innerHTML = tables
      .map((t) => {
        const deadBadge = t.deadTuples > 100 && t.deadRatioPct > 25 ? 'badge-orange' : 'badge-green';
        const analyzed = t.lastAutoAnalyze || t.lastAnalyze;
        const analyzedText = analyzed ? new Date(analyzed).toLocaleString() : 'Never yet';
        return `
        <tr>
          <td><code>${esc(t.tableName)}</code></td>
          <td><strong>${t.liveRows}</strong></td>
          <td>${t.deadTuples}</td>
          <td><span class="badge ${deadBadge}">${t.deadRatioPct}%</span></td>
          <td>${esc(t.totalPretty)}</td>
          <td>${esc(t.indexPretty)}</td>
          <td class="small muted">${esc(analyzedText)}</td>
        </tr>`;
      })
      .join('');
  }
}

function renderDbCounts() {
  const counts = state.dbHealth?.counts;
  const grid = document.getElementById('db-counts-grid');
  if (!counts) {
    grid.innerHTML = '';
    return;
  }
  grid.innerHTML = Object.entries(counts)
    .map(
      ([k, v]) => `
    <div class="count-pill">
      <strong>${v}</strong>
      <span class="muted small">${esc(k)}</span>
    </div>`
    )
    .join('');
}

function renderFinancials() {
  const rep = state.financials;
  const kpiGrid = document.getElementById('fin-kpi-grid');
  const trendList = document.getElementById('fin-trend-list');
  const payBox = document.getElementById('fin-payments-box');
  const statusGrid = document.getElementById('fin-status-grid');
  const catGrid = document.getElementById('fin-categories-grid');
  const storesBody = document.getElementById('fin-stores-body');
  const topBody = document.getElementById('fin-top-items-body');
  const reviewBody = document.getElementById('fin-review-items-body');

  if (!rep) {
    kpiGrid.innerHTML = '';
    trendList.innerHTML = '';
    payBox.innerHTML = '';
    statusGrid.innerHTML = '';
    catGrid.innerHTML = '';
    storesBody.innerHTML = '';
    topBody.innerHTML = '';
    reviewBody.innerHTML = '';
    return;
  }

  const s = rep.summary || {};
  const storeSel = document.getElementById('fin-store-filter');
  const availableStores = rep.availableStores || [];
  storeSel.innerHTML = [
    '<option value="all">All Enterprise Stores</option>',
    ...availableStores.map(
      (st) => `<option value="${esc(st.id)}">${esc(st.name)} (/${esc(st.slug)})</option>`
    ),
  ].join('');
  storeSel.value = state.finStoreId;

  const storeLabel =
    state.finStoreId === 'all'
      ? `All ${availableStores.length} Store(s)`
      : availableStores.find((x) => x.id === state.finStoreId)?.name || 'Selected Store';

  document.getElementById('fin-period-meta').textContent = `${rep.periodLabel} · Scope: ${storeLabel} · Peak: ${s.peakHourLabel || '—'}`;
  document.getElementById('fin-trend-sub').textContent = `${rep.periodLabel} · Gross Order Value: ${fmtMoney(s.grossSubtotal)}`;

  const growthBadge =
    s.revenueGrowthPct == null
      ? { text: rep.period.toUpperCase(), cls: 'badge-blue' }
      : {
          text: `${s.revenueGrowthPct > 0 ? '+' : ''}${s.revenueGrowthPct}% vs prev`,
          cls: s.revenueGrowthPct >= 0 ? 'badge-green' : 'badge-red',
        };

  kpiGrid.innerHTML = [
    {
      label: 'Paid Revenue (incl. 5% GST)',
      cls: 'ok-card',
      badge: growthBadge.text,
      badgeCls: growthBadge.cls,
      val: fmtMoney(s.paidGrandTotal),
      sub: `Net ${fmtMoney(s.paidSubtotal)} + GST ${fmtMoney(s.paidGst)}`,
    },
    {
      label: 'Orders & Conversion',
      cls: '',
      badge: `${s.paidOrders} PAID`,
      badgeCls: 'badge-blue',
      val: s.validOrders ?? 0,
      sub: `${s.unpaidOrders ?? 0} unpaid · ${s.cancelledOrders ?? 0} cancelled`,
    },
    {
      label: 'Average Order Value',
      cls: '',
      badge: 'AOV',
      badgeCls: 'badge-orange',
      val: fmtMoney(s.averageOrderValue),
      sub: `Peak hour: ${s.peakHourLabel || '—'}`,
    },
    {
      label: 'Pending Receivables',
      cls: (s.pendingGrandTotal || 0) > 0 ? 'warn-card' : 'ok-card',
      badge: `${s.unpaidOrders ?? 0} OPEN`,
      badgeCls: (s.unpaidOrders || 0) > 0 ? 'badge-orange' : 'badge-green',
      val: fmtMoney(s.pendingGrandTotal),
      sub: `Cancelled value: ${fmtMoney(s.cancelledAmount)}`,
    },
  ]
    .map(
      (c) => `
    <div class="stat-card ${c.cls}">
      <div class="stat-top">
        <span>${esc(c.label)}</span>
        <span class="badge ${c.badgeCls}">${esc(c.badge)}</span>
      </div>
      <div class="stat-val">${esc(c.val)}</div>
      <div class="stat-sub">${esc(c.sub)}</div>
    </div>`
    )
    .join('');

  const orderedTrend = [...(rep.trend || [])].reverse();
  const visibleTrend =
    state.finTrendExpanded || orderedTrend.length <= 5
      ? orderedTrend
      : orderedTrend.slice(0, 5);
  const maxTrend = Math.max(1, ...orderedTrend.map((b) => b.grossSubtotal || b.paidRevenue || 0));
  trendList.innerHTML =
    orderedTrend.length === 0
      ? '<p class="muted">No orders recorded in this period.</p>'
      : visibleTrend
          .map((b) => {
            const pct = Math.max(Math.round(((b.grossSubtotal || 0) / maxTrend) * 100), b.orders > 0 ? 4 : 0);
            return `
            <div class="bar-row">
              <span class="muted small">${esc(b.label)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
              <span><strong>${fmtMoney(b.paidRevenue)}</strong> <span class="muted small">(${b.orders})</span></span>
            </div>`;
          })
          .join('');

  const trendToggleBtn = document.getElementById('btn-fin-trend-toggle');
  if (trendToggleBtn) {
    if (orderedTrend.length > 5) {
      trendToggleBtn.classList.remove('hidden');
      trendToggleBtn.setAttribute('aria-expanded', String(state.finTrendExpanded));
      trendToggleBtn.textContent = state.finTrendExpanded
        ? 'Show top 5 recent ▴'
        : `Show remaining ${orderedTrend.length - 5} entries (${orderedTrend.length} total) ▾`;
    } else {
      trendToggleBtn.classList.add('hidden');
    }
  }

  payBox.innerHTML = (rep.paymentMethods || [])
    .map(
      (pm) => `
    <div class="pay-box">
      <div class="pay-box-top">
        <span style="text-transform:uppercase;">${esc(pm.method)} (${pm.count})</span>
        <span style="color:var(--orange-dark);">${fmtMoney(pm.grandTotal)}</span>
      </div>
      <div class="mini-progress"><div class="mini-progress-fill" style="width:${pm.sharePct}%"></div></div>
      <p class="muted small">${pm.sharePct}% share · Net ${fmtMoney(pm.subtotal)} + GST ${fmtMoney(pm.gst)}</p>
    </div>`
    )
    .join('');

  statusGrid.innerHTML = (rep.orderStatuses || [])
    .map(
      (st) => `
    <div class="count-pill">
      <strong>${st.count}</strong>
      <span class="muted small" style="text-transform:capitalize;">${esc(st.status)}</span>
    </div>`
    )
    .join('');

  const cats = rep.categories || [];
  catGrid.innerHTML =
    cats.length === 0
      ? '<p class="muted">No category sales in this period.</p>'
      : cats
          .map(
            (c) => `
        <div class="pay-box">
          <div class="pay-box-top">
            <span>${esc(c.category)}</span>
            <span style="color:var(--orange-dark);">${fmtMoney(c.revenue)}</span>
          </div>
          <div class="mini-progress"><div class="mini-progress-fill" style="width:${c.sharePct}%"></div></div>
          <p class="muted small">${c.unitsSold} unit(s) sold · ${c.sharePct}% share</p>
        </div>`
          )
          .join('');

  const sb = rep.storeBreakdown || [];
  storesBody.innerHTML =
    sb.length === 0
      ? '<tr><td colspan="9" class="muted">No store financial records found.</td></tr>'
      : sb
          .map(
            (st) => `
        <tr>
          <td><strong>${esc(st.name)}</strong> <span class="muted small">(/${esc(st.slug)})</span></td>
          <td><span class="badge ${st.isActive ? 'badge-green' : 'badge-red'}">${st.isActive ? 'Active' : 'Suspended'}</span></td>
          <td>${st.ordersCount} (${st.paidOrdersCount} paid)</td>
          <td><strong>${fmtMoney(st.paidRevenue)}</strong></td>
          <td>${fmtMoney(st.gstCollected)}</td>
          <td><strong style="color:var(--orange-dark);">${fmtMoney(st.paidGrandTotal)}</strong></td>
          <td>${fmtMoney(st.pendingCollection)}</td>
          <td>${fmtMoney(st.avgOrderValue)}</td>
          <td class="small">${esc(st.topItem || '—')}</td>
        </tr>`
          )
          .join('');

  const topItems = rep.topPerformers || [];
  document.getElementById('fin-top-badge').textContent = `${topItems.length} item(s)`;
  topBody.innerHTML =
    topItems.length === 0
      ? '<tr><td colspan="6" class="muted">No item sales yet in this period.</td></tr>'
      : topItems
          .map(
            (it, idx) => `
        <tr>
          <td><span class="badge ${idx === 0 ? 'badge-orange' : 'badge-green'}">#${idx + 1}</span></td>
          <td><strong>${esc(it.name)}</strong>${it.storeName ? `<div class="muted small">${esc(it.storeName)}</div>` : ''}</td>
          <td>${esc(it.category)}</td>
          <td><strong>${it.unitsSold}</strong></td>
          <td><strong>${fmtMoney(it.revenue)}</strong></td>
          <td><span class="badge badge-green">${it.revenueSharePct}%</span></td>
        </tr>`
          )
          .join('');

  const reviewItems = rep.needsReview || [];
  document.getElementById('fin-review-badge').textContent = `${reviewItems.length} flagged`;
  reviewBody.innerHTML =
    reviewItems.length === 0
      ? '<tr><td colspan="5" class="muted">All menu items are selling well and in stock.</td></tr>'
      : reviewItems
          .map(
            (it) => `
        <tr>
          <td><strong>${esc(it.name)}</strong>${it.storeName ? `<div class="muted small">${esc(it.storeName)}</div>` : ''}</td>
          <td>${esc(it.category)}</td>
          <td>${it.unitsSold}</td>
          <td><span class="badge ${it.inStock ? 'badge-green' : 'badge-red'}">${it.inStock ? 'In Stock' : 'Out'}</span></td>
          <td class="small">${esc(it.reviewReason)}</td>
        </tr>`
          )
          .join('');
}

async function loadFinancials() {
  const qs = new URLSearchParams({ period: state.finPeriod, storeId: state.finStoreId });
  const res = await api(`/api/superadmin/db/financials?${qs.toString()}`);
  state.financials = res.data;
  renderFinancials();
}

function renderSqlTable(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return '<span class="muted">Query returned 0 rows.</span>';
  }
  const cols = Object.keys(rows[0]);
  return `
    <div class="table-wrap" style="margin-top:0;">
      <table>
        <thead>
          <tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) =>
                `<tr>${cols
                  .map((c) => `<td>${esc(typeof r[c] === 'object' && r[c] !== null ? JSON.stringify(r[c]) : r[c])}</td>`)
                  .join('')}</tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`;
}

async function refreshAll() {
  try {
    const [servicesRes, overviewRes, storesRes, ownersRes, healthRes, finRes] = await Promise.all([
      api('/api/superadmin/controls/services'),
      api('/api/superadmin/db/overview'),
      api('/api/superadmin/stores'),
      api('/api/superadmin/owners'),
      api('/api/superadmin/db/health'),
      api(`/api/superadmin/db/financials?period=${encodeURIComponent(state.finPeriod)}&storeId=${encodeURIComponent(state.finStoreId)}`),
    ]);
    state.services = servicesRes.data;
    state.overview = overviewRes.data;
    state.stores = storesRes.data;
    state.owners = ownersRes.data;
    state.dbHealth = healthRes.data;
    state.financials = finRes.data;

    renderServices();
    renderKPIs();
    renderOverviewStoresTable();
    renderStoresAndOwners();
    renderFinancials();
    renderDbHealthCheckup();
    renderDbCounts();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ---------- Event Listeners ----------
document.addEventListener('DOMContentLoaded', async () => {
  const tabDev = document.getElementById('tab-devkey');
  const tabLogin = document.getElementById('tab-login');
  const devForm = document.getElementById('devkey-form');
  const loginForm = document.getElementById('login-form');

  document.getElementById('toggle-devkey-vis').addEventListener('click', (e) => {
    const inp = document.getElementById('devkey-input');
    const isHidden = inp.type === 'password';
    inp.type = isHidden ? 'text' : 'password';
    e.target.textContent = isHidden ? 'Hide' : 'Show';
  });

  tabDev.addEventListener('click', () => {
    tabDev.classList.add('active');
    tabLogin.classList.remove('active');
    devForm.classList.remove('hidden');
    loginForm.classList.add('hidden');
    showAuthError('');
  });

  tabLogin.addEventListener('click', () => {
    tabLogin.classList.add('active');
    tabDev.classList.remove('active');
    loginForm.classList.remove('hidden');
    devForm.classList.add('hidden');
    showAuthError('');
  });

  devForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const key = document.getElementById('devkey-input').value.trim();
    saveAuth({ type: 'dev_key', value: key });
    try {
      await unlockAndBoot();
    } catch (err) {
      clearAuth();
      showAuthError(err.message);
    }
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    try {
      const res = await api('/api/superadmin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      saveAuth({ type: 'jwt', value: res.data.token });
      await unlockAndBoot();
    } catch (err) {
      clearAuth();
      showAuthError(err.message);
    }
  });

  // Navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.getElementById('quick-assign-btn').addEventListener('click', () => switchView('assign'));
  document.getElementById('overview-add-btn').addEventListener('click', () => switchView('assign'));

  document.getElementById('refresh-all-btn').addEventListener('click', () => {
    refreshAll().then(() => showToast('Enterprise data refreshed'));
  });

  document.getElementById('logout-btn').addEventListener('click', () => {
    clearAuth();
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
  });

  // Live auto-slug preview
  const updateSlugPreview = () => {
    const customSlug = document.getElementById('new-store-slug').value.trim();
    const storeName = document.getElementById('new-store-name').value.trim();
    const ownerName = document.getElementById('owner-name').value.trim();
    const slug = slugifyPreview(customSlug || storeName || (ownerName ? `${ownerName}-cafe` : 'new-store'));
    document.getElementById('slug-preview-url').textContent = `http://localhost:3000/s/${slug}/1`;
  };
  document.getElementById('new-store-name').addEventListener('input', updateSlugPreview);
  document.getElementById('new-store-slug').addEventListener('input', updateSlugPreview);
  document.getElementById('owner-name').addEventListener('input', updateSlugPreview);

  document.getElementById('owner-role').addEventListener('change', (e) => {
    document.getElementById('store-assignment-box').classList.toggle('hidden', e.target.value === 'superadmin');
  });

  document.getElementById('store-assign-mode').addEventListener('change', (e) => {
    const isNew = e.target.value === 'new';
    document.getElementById('new-store-fields').classList.toggle('hidden', !isNew);
    document.getElementById('existing-store-fields').classList.toggle('hidden', isNew);
  });

  // Search inputs
  document.getElementById('store-search').addEventListener('input', (e) => {
    state.storeSearch = e.target.value;
    renderStoresAndOwners();
  });
  document.getElementById('owner-search').addEventListener('input', (e) => {
    state.ownerSearch = e.target.value;
    renderStoresAndOwners();
  });

  // Assign new Store Owner submit
  document.getElementById('assign-owner-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('assign-submit-btn');
    const resultBox = document.getElementById('provision-result');
    resultBox.classList.add('hidden');
    btn.disabled = true;

    try {
      const name = document.getElementById('owner-name').value.trim();
      const email = document.getElementById('owner-email').value.trim();
      const password = document.getElementById('owner-password').value;
      const role = document.getElementById('owner-role').value;
      const mode = document.getElementById('store-assign-mode').value;

      const payload = { name, email, password, role };
      if (role !== 'superadmin') {
        if (mode === 'existing') {
          payload.storeId = document.getElementById('existing-store-select').value;
        } else {
          payload.store = {
            name: document.getElementById('new-store-name').value.trim() || `${name}'s Cafe`,
            slug: document.getElementById('new-store-slug').value.trim() || undefined,
            plan: document.getElementById('new-store-plan').value,
            initialTables: Number(document.getElementById('new-store-tables').value || 4),
          };
        }
      }

      const res = await api('/api/superadmin/owners', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const assignedStore = res.data?.store;
      if (assignedStore) {
        const customerMenuUrl = `http://localhost:3000/s/${assignedStore.slug}/1`;
        resultBox.innerHTML = `
          <div><strong>Owner Assigned &amp; Provisioned!</strong></div>
          <div class="mt-4">Store: <strong>${esc(assignedStore.name)}</strong> (<code>/${esc(assignedStore.slug)}</code>)</div>
          <div class="mt-4">Owner Login: <code>http://localhost:3000/admin/login</code> (${esc(email)})</div>
          <div class="mt-4">Customer Menu: <a href="${esc(customerMenuUrl)}" target="_blank" rel="noreferrer">${esc(customerMenuUrl)}</a></div>
        `;
      } else {
        resultBox.innerHTML = `Created SuperAdmin account <strong>${esc(email)}</strong>.`;
      }
      resultBox.classList.remove('hidden');

      e.target.reset();
      document.getElementById('new-store-tables').value = '4';
      updateSlugPreview();
      showToast('Store owner created & provisioned!');
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Delegated actions for stores & owners
  document.addEventListener('click', async (e) => {
    const toggleBtn = e.target.closest('[data-toggle-store]');
    if (toggleBtn) {
      const id = toggleBtn.dataset.toggleStore;
      const currentlyActive = toggleBtn.dataset.active === 'true';
      try {
        await api(`/api/superadmin/controls/stores/${id}/toggle`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !currentlyActive }),
        });
        showToast(!currentlyActive ? 'Store activated' : 'Store suspended');
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const delStoreBtn = e.target.closest('[data-delete-store]');
    if (delStoreBtn) {
      const id = delStoreBtn.dataset.deleteStore;
      const name = delStoreBtn.dataset.name;
      if (!confirm(`Delete store "${name}" and all its menu, tables, and orders?`)) return;
      try {
        await api(`/api/superadmin/stores/${id}`, { method: 'DELETE' });
        showToast(`Deleted store "${name}"`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const resetPassBtn = e.target.closest('[data-reset-pass]');
    if (resetPassBtn) {
      const id = resetPassBtn.dataset.resetPass;
      const email = resetPassBtn.dataset.email;
      const newPass = prompt(`Enter new password for ${email}:`);
      if (!newPass) return;
      try {
        await api(`/api/superadmin/owners/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ password: newPass }),
        });
        showToast(`Password updated for ${email}`);
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const delOwnerBtn = e.target.closest('[data-delete-owner]');
    if (delOwnerBtn) {
      const id = delOwnerBtn.dataset.deleteOwner;
      const email = delOwnerBtn.dataset.email;
      if (!confirm(`Delete account "${email}"?`)) return;
      try {
        await api(`/api/superadmin/owners/${id}`, { method: 'DELETE' });
        showToast(`Deleted ${email}`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  // Enterprise Financials controls
  document.getElementById('fin-period-pills').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-fin-period]');
    if (!btn) return;
    state.finPeriod = btn.dataset.finPeriod;
    state.finTrendExpanded = false;
    document.querySelectorAll('[data-fin-period]').forEach((b) => {
      b.classList.toggle('active', b.dataset.finPeriod === state.finPeriod);
    });
    try {
      await loadFinancials();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('fin-store-filter').addEventListener('change', async (e) => {
    state.finStoreId = e.target.value;
    state.finTrendExpanded = false;
    try {
      await loadFinancials();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-fin-trend-toggle').addEventListener('click', () => {
    state.finTrendExpanded = !state.finTrendExpanded;
    renderFinancials();
  });

  document.getElementById('btn-fin-refresh').addEventListener('click', async () => {
    try {
      await loadFinancials();
      showToast('Financial report updated');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-fin-export').addEventListener('click', () => {
    const rep = state.financials;
    if (!rep) return;
    const s = rep.summary || {};
    const lines = [
      ['Enterprise Financials', rep.periodLabel],
      ['Paid Revenue (Subtotal)', s.paidSubtotal],
      ['GST (5%)', s.paidGst],
      ['Paid Grand Total', s.paidGrandTotal],
      ['Pending Receivables', s.pendingGrandTotal],
      ['Average Order Value', s.averageOrderValue],
      ['Valid Orders', s.validOrders],
      ['Cancelled Orders', s.cancelledOrders],
      [],
      ['Store', 'Orders', 'Paid Revenue', 'GST', 'Grand Total', 'Pending', 'Top Item'],
      ...(rep.storeBreakdown || []).map((st) => [
        `"${st.name.replace(/"/g, '""')}"`,
        st.ordersCount,
        st.paidRevenue,
        st.gstCollected,
        st.paidGrandTotal,
        st.pendingCollection,
        `"${(st.topItem || '').replace(/"/g, '""')}"`,
      ]),
      [],
      ['Top Performing Items', 'Category', 'Units Sold', 'Revenue'],
      ...(rep.topPerformers || []).map((it) => [
        `"${it.name.replace(/"/g, '""')}"`,
        `"${it.category}"`,
        it.unitsSold,
        it.revenue,
      ]),
      [],
      ['Items Needing Review', 'Category', 'Units Sold', 'In Stock', 'Review Reason'],
      ...(rep.needsReview || []).map((it) => [
        `"${it.name.replace(/"/g, '""')}"`,
        `"${it.category}"`,
        it.unitsSold,
        it.inStock ? 'Yes' : 'No',
        `"${(it.reviewReason || '').replace(/"/g, '""')}"`,
      ]),
    ];
    const csv = lines.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `digimenu-enterprise-financials-${rep.period}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Enterprise financial CSV exported');
  });

  // DB Controls, Live Checkup & SQL Inspector
  document.getElementById('btn-run-checkup').addEventListener('click', async () => {
    const btn = document.getElementById('btn-run-checkup');
    btn.disabled = true;
    btn.textContent = 'Running...';
    try {
      const healthRes = await api('/api/superadmin/db/health');
      state.dbHealth = healthRes.data;
      renderDbHealthCheckup();
      renderDbCounts();
      renderServices();
      showToast(
        `DB Checkup: ${healthRes.data.overallStatus} (${healthRes.data.summary?.passed}/${healthRes.data.summary?.totalChecks} passed)`
      );
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ Run Live Checkup';
    }
  });

  document.getElementById('db-checks-body').addEventListener('click', async (e) => {
    const fixBtn = e.target.closest('[data-db-fix]');
    if (!fixBtn) return;
    const action = fixBtn.dataset.dbFix;
    fixBtn.disabled = true;
    try {
      if (action === 'seed_defaults') {
        await api('/api/superadmin/db/seed-defaults', { method: 'POST' });
        showToast('Flagship default store & orphan rows synced');
      } else if (action === 'reset_tables') {
        const res = await api('/api/superadmin/controls/tables/reset', { method: 'PATCH', body: '{}' });
        showToast(res.message);
      }
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      fixBtn.disabled = false;
    }
  });

  document.getElementById('btn-seed-defaults').addEventListener('click', async () => {
    try {
      await api('/api/superadmin/db/seed-defaults', { method: 'POST' });
      showToast('Default flagship store synced');
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-reset-tables').addEventListener('click', async () => {
    try {
      const res = await api('/api/superadmin/controls/tables/reset', { method: 'PATCH', body: '{}' });
      showToast(res.message);
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-bulk-instock').addEventListener('click', async () => {
    try {
      const res = await api('/api/superadmin/controls/menu/bulk-stock', {
        method: 'PATCH',
        body: JSON.stringify({ inStock: true }),
      });
      showToast(res.message);
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-dump-db').addEventListener('click', async () => {
    try {
      const dump = await api('/api/superadmin/db/dump');
      const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `digimenu-db-dump-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Database snapshot downloaded');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-reset-orders').addEventListener('click', async () => {
    const typed = prompt('Type RESET_ALL_ORDERS to permanently delete all orders across all stores:');
    if (typed !== 'RESET_ALL_ORDERS') return;
    try {
      const res = await api('/api/superadmin/db/reset-orders', {
        method: 'POST',
        body: JSON.stringify({ confirm: 'RESET_ALL_ORDERS' }),
      });
      showToast(res.message);
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('sql-input').value = btn.dataset.sql;
    });
  });

  document.getElementById('sql-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = document.getElementById('sql-result');
    const sql = document.getElementById('sql-input').value.trim();
    out.textContent = 'Running query...';
    try {
      const res = await api('/api/superadmin/db/query', {
        method: 'POST',
        body: JSON.stringify({ sql }),
      });
      out.innerHTML = renderSqlTable(res.data);
    } catch (err) {
      out.innerHTML = `<span style="color:var(--red);font-weight:600;">${esc(err.message)}</span>`;
    }
  });

  // Auto-restore saved auth session
  const saved = localStorage.getItem(STORAGE_AUTH_KEY);
  if (saved) {
    try {
      state.auth = JSON.parse(saved);
      await unlockAndBoot();
    } catch {
      clearAuth();
    }
  }
});
