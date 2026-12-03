/* Freight-Flow Express — Shell Add-ons (Notification Marks + Staff Switcher + Availability + Courier & CSR Picker Sync)
 * Hooks onto window.FF without modifying frontend/js/api.js.
 */
(function () {
  'use strict';
  const FF = window.FF;
  if (!FF || !FF.mountShell || !FF.apiFetch) return;

  const NOTIF_KEY = 'ff_notifications_v1';
  const MAX_NOTIFS = 30;

  const AVAIL_META = {
    Available: { dot: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Available' },
    Excused: { dot: 'bg-amber-400', pill: 'bg-amber-50 text-amber-800 border-amber-200', label: 'Excused' },
    Absent: { dot: 'bg-rose-500', pill: 'bg-rose-50 text-rose-700 border-rose-200', label: 'Absent' },
  };

  const AVAIL_ORDER = { Available: 0, Excused: 1, Absent: 2 };

  const store = {
    get(k, fb) {
      try { const v = localStorage.getItem(k); return v === null ? fb : JSON.parse(v); } catch (e) { return fb; }
    },
    set(k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ }
    },
  };

  const toList = (res) => {
    if (Array.isArray(res)) return res;
    if (!res || typeof res !== 'object') return [];
    return res.data || res.items || res.results || [];
  };

  const initials = (name) =>
    String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  // Shared caches so modals, dropdowns, and notifications stay in sync
  const staffCache = new Map();
  const branchCache = new Map();

  function rememberStaff(list) {
    toList(list).forEach((st) => {
      if (st && st.staff_id !== undefined) {
        staffCache.set(Number(st.staff_id), st);
      }
    });
  }

  function rememberBranches(list) {
    toList(list).forEach((b) => {
      if (b && b.branch_id !== undefined) {
        branchCache.set(Number(b.branch_id), b.branch_name);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 1. Notification Store & Automatic Event Recorder
  // ---------------------------------------------------------------------------
  function getNotifs() {
    return store.get(NOTIF_KEY, []);
  }

  function saveNotifs(list) {
    store.set(NOTIF_KEY, list.slice(0, MAX_NOTIFS));
  }

  function pushNotif({ title, detail, icon = 'bell', tone = 'blue', href = '#', roles = ['Customer', 'Manager', 'Courier', 'CSR'] }) {
    const list = getNotifs();
    list.unshift({
      id: 'n_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title,
      detail,
      icon,
      tone,
      href,
      roles,
      readBy: [],
      createdAt: new Date().toISOString(),
    });
    saveNotifs(list);
    renderNotifUI();
  }

  function markAllRead(role) {
    const list = getNotifs().map((n) => ({
      ...n,
      readBy: n.readBy.includes(role) ? n.readBy : [...n.readBy, role],
    }));
    saveNotifs(list);
    renderNotifUI();
  }

  function markOneRead(id, role) {
    const list = getNotifs().map((n) =>
      n.id === id && !n.readBy.includes(role) ? { ...n, readBy: [...n.readBy, role] } : n
    );
    saveNotifs(list);
    renderNotifUI();
  }

  async function resolveStaffName(staffId) {
    if (!staffId) return null;
    const cached = staffCache.get(Number(staffId));
    if (cached && cached.name) return cached.name;
    try {
      const st = await origApiFetch('/staff/' + staffId, { silent: true });
      rememberStaff([st]);
      return st?.name || null;
    } catch (e) {
      return null;
    }
  }

  // Classify successful POST / PATCH / PUT / DELETE calls into human-readable notifications
  async function recordMutation(method, endpoint, reqBody, resData) {
    const clean = endpoint.split('?')[0].replace(/\/+$/, '');
    const parsedBody = typeof reqBody === 'string' ? (() => { try { return JSON.parse(reqBody); } catch (e) { return {}; } })() : (reqBody || {});

    // Bookings
    if (clean === '/bookings' && method === 'POST') {
      const id = resData?.booking_id ?? resData?.booking?.booking_id ?? '';
      return pushNotif({
        title: `New booking created${id ? ` (#${id})` : ''}`,
        detail: 'A customer submitted a new shipment booking.',
        icon: 'package-plus',
        tone: 'blue',
        href: 'payments.html',
        roles: ['Customer', 'Manager', 'Courier'],
      });
    }
    if (/^\/bookings\/\d+/.test(clean) && (method === 'PATCH' || method === 'PUT')) {
      const status = resData?.booking_status || parsedBody?.booking_status;
      return pushNotif({
        title: `Booking updated${status ? `: ${status}` : ''}`,
        detail: `Booking record (#${clean.split('/').pop()}) status changed.`,
        icon: 'calendar-check',
        tone: status === 'Cancelled' ? 'rose' : 'emerald',
        href: 'shipments.html',
        roles: ['Customer', 'Manager'],
      });
    }

    // Parcels & Courier Assignment (includes assigned courier's name + assigning manager's name)
    if (clean === '/parcels' && method === 'POST') {
      const trk = resData?.tracking_number || '';
      return pushNotif({
        title: `New parcel booked${trk ? ` (${trk})` : ''}`,
        detail: `${resData?.item_name || 'Parcel'} is now registered for delivery.`,
        icon: 'package',
        tone: 'blue',
        href: 'courier.html',
        roles: ['Customer', 'Manager', 'Courier'],
      });
    }
    const assignedStaffId = parsedBody?.staff_id ?? resData?.staff_id;
    const isCourierAssign =
      /^\/parcels\/\d+\/assign/.test(clean) ||
      (clean === '/delivery-team' && method === 'POST') ||
      (/^\/parcels\/\d+/.test(clean) && assignedStaffId !== undefined && assignedStaffId !== null);

    if (isCourierAssign) {
      const [courierName, actor] = await Promise.all([
        resData?.staff_name || resData?.courier_name || resolveStaffName(assignedStaffId),
        FF.currentUser().catch(() => null),
      ]);
      const parcelId = parsedBody?.parcel_id ?? resData?.parcel_id ?? (clean.match(/^\/parcels\/(\d+)/)?.[1] || '');
      const trk = resData?.tracking_number || (parcelId ? `Parcel #${parcelId}` : 'a parcel');
      const who = courierName || (assignedStaffId ? `Courier #${assignedStaffId}` : 'a courier');
      const by = actor && actor.name ? ` by ${actor.name}` : '';
      return pushNotif({
        title: `Courier assigned: ${who}`,
        detail: `Assigned${by} to ${trk}.`,
        icon: 'truck',
        tone: 'amber',
        href: 'courier.html',
        roles: ['Customer', 'Manager', 'Courier'],
      });
    }
    if (/^\/parcels\/\d+/.test(clean) && (method === 'PATCH' || method === 'PUT')) {
      const st = resData?.current_status || parsedBody?.current_status;
      const trk = resData?.tracking_number || `#${clean.split('/').pop()}`;
      return pushNotif({
        title: `Parcel ${trk}${st ? ` → ${st}` : ' updated'}`,
        detail: st === 'Delivered' ? 'Parcel has been delivered to the receiver.' : 'Shipment progress status was updated.',
        icon: st === 'Delivered' ? 'circle-check' : 'truck',
        tone: st === 'Delivered' ? 'emerald' : st === 'Failed' ? 'rose' : 'amber',
        href: 'shipments.html',
        roles: ['Customer', 'Manager', 'Courier'],
      });
    }

    // Payments
    if (clean === '/payments' && method === 'POST') {
      const amt = resData?.amount ? FF.peso(resData.amount) : '';
      return pushNotif({
        title: `Payment received${amt ? ` (${amt})` : ''}`,
        detail: `Booking #${resData?.booking_id || ''} marked ${resData?.payment_status || 'Paid'}.`,
        icon: 'credit-card',
        tone: 'emerald',
        href: 'payments.html',
        roles: ['Customer', 'Manager'],
      });
    }
    if (/^\/payments\/\d+/.test(clean) && (method === 'PATCH' || method === 'PUT')) {
      const st = resData?.payment_status || parsedBody?.payment_status || 'Updated';
      return pushNotif({
        title: `Payment ${st.toLowerCase()}`,
        detail: `Payment #${clean.split('/').pop()} status is now ${st}.`,
        icon: 'credit-card',
        tone: st === 'Voided' || st === 'Failed' ? 'rose' : 'emerald',
        href: 'payments.html',
        roles: ['Customer', 'Manager'],
      });
    }

    // Complaints
    if (clean === '/complaints' && method === 'POST') {
      const cid = resData?.complaint_id ? `#${resData.complaint_id}` : '';
      const cat = resData?.category || parsedBody?.category || 'Support ticket';
      return pushNotif({
        title: `New complaint filed ${cid}`.trim(),
        detail: `${cat} submitted and awaiting CSR review.`,
        icon: 'message-square-warning',
        tone: 'amber',
        href: 'complaints.html',
        roles: ['Customer', 'CSR', 'Manager'],
      });
    }
    if (/^\/complaints\/\d+/.test(clean) && (method === 'PATCH' || method === 'PUT')) {
      const cid = `#${clean.split('/').pop()}`;
      const st = resData?.status || parsedBody?.status;
      const resolved = st === 'Resolved' || st === 'Dismissed';
      const handlerName = resData?.staff_name || (resData?.staff_id ? await resolveStaffName(resData.staff_id) : null);
      return pushNotif({
        title: resolved ? `Complaint ${cid} ${st.toLowerCase()}` : `Complaint ${cid} updated${st ? ` (${st})` : ''}`,
        detail: resolved
          ? `Closed${handlerName ? ` by ${handlerName}` : ''} with a recorded outcome.`
          : handlerName ? `Assigned to ${handlerName}.` : 'Ticket updated.',
        icon: resolved ? 'circle-check' : 'headset',
        tone: resolved ? 'emerald' : 'blue',
        href: 'complaints.html',
        roles: ['Customer', 'CSR', 'Manager'],
      });
    }
  }

  // Wrap FF.apiFetch non-destructively to cache staff records & record mutation activity
  const origApiFetch = FF.apiFetch;
  FF.apiFetch = async function (endpoint, options = {}) {
    const method = ((options && options.method) || 'GET').toUpperCase();
    const result = await origApiFetch.apply(this, arguments);
    const clean = String(endpoint || '').split('?')[0].replace(/\/+$/, '');
    if (clean === '/staff') {
      rememberStaff(result);
    } else if (/^\/staff\/\d+$/.test(clean) && result && result.staff_id !== undefined) {
      rememberStaff([result]);
    } else if (clean === '/branches') {
      rememberBranches(result);
    }
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      recordMutation(method, endpoint, options.body, result).catch(() => { /* never break API calls */ });
    }
    return result;
  };

  // ---------------------------------------------------------------------------
  // 2A. Link Staff Availability into Manager's "Assign Courier" Modal
  // ---------------------------------------------------------------------------
  async function enhanceCourierPickerModals() {
    const radios = Array.from(document.querySelectorAll('input[type="radio"]')).filter(
      (r) => !r.dataset.ffAvailChecked && /^\d+$/.test(String(r.value || '').trim())
    );
    if (!radios.length) return;

    // Fetch fresh /staff statuses whenever a courier picker modal opens
    try {
      const res = await origApiFetch('/staff', { query: { limit: 100 }, silent: true });
      rememberStaff(res);
    } catch (e) {
      if (staffCache.size === 0) return;
    }

    const containers = new Set();

    radios.forEach((radio) => {
      radio.dataset.ffAvailChecked = '1';
      const staff = staffCache.get(Number(radio.value));
      if (!staff || staff.role !== 'Courier') return;

      const card = radio.closest('label') || radio.parentElement;
      if (!card || card.dataset.ffAvailEnhanced) return;
      card.dataset.ffAvailEnhanced = '1';

      const status = staff.availability_status || 'Available';
      const reason = (staff.availability_reason || '').trim();
      const meta = AVAIL_META[status] || AVAIL_META.Available;

      card.dataset.ffAvailRank = String(AVAIL_ORDER[status] ?? 0);
      if (card.parentElement) containers.add(card.parentElement);

      // 1. Add colored availability dot to the courier's initials avatar
      const avatar = Array.from(card.querySelectorAll('span, div')).find(
        (el) => el !== radio && el.classList && el.classList.contains('rounded-full') && el.textContent.trim().length <= 3
      );
      if (avatar) {
        avatar.classList.add('relative');
        const dot = document.createElement('span');
        dot.className = `absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white ${meta.dot}`;
        dot.title = status === 'Excused' && reason ? `Excused: ${reason}` : status;
        avatar.appendChild(dot);
      }

      // 2. Show excuse reason underneath the branch/parcel line when Excused
      if (status === 'Excused' && reason) {
        const textWrap = Array.from(card.children).find(
          (el) => el !== radio && el !== avatar && el.querySelector('div, span')
        );
        if (textWrap) {
          const reasonEl = document.createElement('div');
          reasonEl.className = 'text-xs text-amber-800 mt-0.5';
          reasonEl.textContent = `Reason: ${reason}`;
          textWrap.appendChild(reasonEl);
        }
      }

      // 3. Add right-aligned availability pill (Available / Excused / Absent)
      const pill = document.createElement('span');
      pill.className = `ml-auto px-2.5 py-0.5 rounded-full border text-xs font-semibold shrink-0 ${meta.pill}`;
      pill.textContent = status;
      card.appendChild(pill);

      // 4. Prevent selecting Absent or Excused couriers
      if (status !== 'Available') {
        const wasChecked = radio.checked;
        radio.disabled = true;
        radio.checked = false;
        card.classList.add('opacity-60', '!cursor-not-allowed', 'bg-slate-50/80');
        card.title = `${staff.name} is ${status}${reason ? ` (${reason})` : ''} and cannot be assigned.`;
        if (wasChecked) {
          radio.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });

    // Sort Available couriers first, followed by Excused, then Absent
    containers.forEach((listEl) => {
      const cards = Array.from(listEl.children).filter((el) => el.dataset && el.dataset.ffAvailEnhanced);
      if (cards.length > 1) {
        cards
          .sort((a, b) => Number(a.dataset.ffAvailRank) - Number(b.dataset.ffAvailRank))
          .forEach((c) => listEl.appendChild(c));
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 2B. Link Staff Availability into Manager's "Select a CSR..." Dropdown
  // ---------------------------------------------------------------------------
  async function enhanceCsrPickerSelects() {
    const selects = Array.from(document.querySelectorAll('select')).filter((sel) => {
      if (sel.dataset.ffCsrEnhanced) return false;
      const firstOpt = sel.options && sel.options[0];
      return firstOpt && /select a csr/i.test(firstOpt.textContent.trim());
    });
    if (!selects.length) return;

    // Fetch fresh /staff (and /branches for branch names) whenever a CSR dropdown appears
    try {
      const [staffRes, branchRes] = await Promise.all([
        origApiFetch('/staff', { query: { limit: 100 }, silent: true }),
        branchCache.size
          ? Promise.resolve(null)
          : origApiFetch('/branches', { query: { limit: 100 }, silent: true }).catch(() => null),
      ]);
      rememberStaff(staffRes);
      if (branchRes) rememberBranches(branchRes);
    } catch (e) {
      if (staffCache.size === 0) return;
    }

    selects.forEach((sel) => {
      sel.dataset.ffCsrEnhanced = '1';
      const placeholderOpt = sel.options[0];
      const csrOptions = Array.from(sel.options).slice(1);
      if (!csrOptions.length) return;

      const entries = csrOptions.map((opt) => {
        const staffId = Number(opt.value);
        const staff = staffCache.get(staffId);
        const baseName = (staff && staff.name) || opt.dataset.baseName || opt.textContent.trim();
        opt.dataset.baseName = baseName;

        const status = (staff && staff.availability_status) || 'Available';
        const reason = ((staff && staff.availability_reason) || '').trim();
        const branchName = staff && staff.branch_id ? (branchCache.get(Number(staff.branch_id)) || `Branch #${staff.branch_id}`) : '';

        // Update native <option> label + disable Excused/Absent CSRs
        if (status === 'Available') {
          opt.textContent = `${baseName} — Available`;
          opt.disabled = false;
        } else if (status === 'Excused') {
          opt.textContent = `${baseName} — Excused${reason ? ` (${reason})` : ''}`;
          opt.disabled = true;
        } else {
          opt.textContent = `${baseName} — ${status}`;
          opt.disabled = true;
        }

        return {
          opt,
          staffId,
          name: baseName,
          status,
          reason,
          branchName,
          rank: AVAIL_ORDER[status] ?? 0,
        };
      });

      // Sort Available CSRs first, followed by Excused, then Absent
      entries.sort((a, b) => a.rank - b.rank || a.staffId - b.staffId);
      sel.innerHTML = '';
      sel.appendChild(placeholderOpt);
      entries.forEach((entry) => sel.appendChild(entry.opt));

      // Clear selection if the preselected CSR is Excused or Absent
      const chosenEntry = entries.find((e) => String(e.staffId) === String(sel.value));
      if (chosenEntry && chosenEntry.status !== 'Available') {
        sel.value = '';
      }

      // Render visual CSR availability cards right below the <select> (matching Courier picker UI)
      let roster = sel.parentElement && sel.parentElement.querySelector('.ff-csr-roster');
      if (!roster) {
        roster = document.createElement('div');
        roster.className = 'ff-csr-roster mt-2.5 space-y-2';
        sel.insertAdjacentElement('afterend', roster);
      }

      const renderRoster = () => {
        const currentVal = String(sel.value);
        roster.innerHTML = entries.map((e) => {
          const meta = AVAIL_META[e.status] || AVAIL_META.Available;
          const isAvail = e.status === 'Available';
          const isSelected = isAvail && currentVal === String(e.staffId);
          return `
            <button type="button" data-pick-csr="${FF.esc(e.staffId)}" ${isAvail ? '' : 'disabled'}
              title="${isAvail ? `Assign to ${FF.esc(e.name)}` : `${FF.esc(e.name)} is ${FF.esc(e.status)}${e.reason ? ` (${FF.esc(e.reason)})` : ''} and cannot be assigned.`}"
              class="w-full text-left flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                isSelected
                  ? 'border-royal bg-blue-50/70 ring-2 ring-blue-500/20'
                  : isAvail
                    ? 'border-line bg-white hover:border-blue-300 cursor-pointer'
                    : 'border-line bg-slate-50/80 opacity-60 !cursor-not-allowed'
              }">
              <span class="relative w-8 h-8 rounded-full ${isSelected ? 'bg-royal text-white' : 'bg-slate-100 text-slate-700'} grid place-items-center text-xs font-bold shrink-0">
                ${FF.esc(initials(e.name))}
                <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${meta.dot}"></span>
              </span>
              <span class="min-w-0 flex-1">
                <span class="block text-xs font-semibold text-slate-900 truncate">${FF.esc(e.name)}</span>
                ${e.branchName ? `<span class="block text-[11px] text-slate-500 truncate">${FF.esc(e.branchName)}</span>` : ''}
                ${e.status === 'Excused' && e.reason ? `<span class="block text-[11px] text-amber-800 mt-0.5">Reason: ${FF.esc(e.reason)}</span>` : ''}
              </span>
              <span class="ml-auto px-2 py-0.5 rounded-full border text-[11px] font-semibold shrink-0 ${meta.pill}">${FF.esc(e.status)}</span>
            </button>`;
        }).join('');

        roster.querySelectorAll('[data-pick-csr]:not(:disabled)').forEach((btn) => {
          btn.addEventListener('click', () => {
            sel.value = btn.dataset.pickCsr;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            renderRoster();
          });
        });
      };

      sel.addEventListener('change', renderRoster);
      renderRoster();
    });
  }

  let modalScanTimer = null;
  const bodyObserver = new MutationObserver(() => {
    clearTimeout(modalScanTimer);
    modalScanTimer = setTimeout(() => {
      enhanceCourierPickerModals().catch(() => { /* ignore */ });
      enhanceCsrPickerSelects().catch(() => { /* ignore */ });
    }, 30);
  });
  if (document.body) {
    bodyObserver.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      bodyObserver.observe(document.body, { childList: true, subtree: true });
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Render Notification Bell + Sidebar Count Marks
  // ---------------------------------------------------------------------------
  const TONE_CLS = {
    blue: 'bg-blue-50 text-royal',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
  };

  function renderNotifUI() {
    const role = FF.session.get().role;
    const items = getNotifs().filter((n) => !n.roles || n.roles.includes(role));
    const unread = items.filter((n) => !n.readBy.includes(role));

    const badge = document.getElementById('ff-notif-badge');
    if (badge) {
      if (unread.length > 0) {
        badge.textContent = unread.length > 9 ? '9+' : String(unread.length);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    const listEl = document.getElementById('ff-notif-list');
    if (!listEl) return;

    if (!items.length) {
      listEl.innerHTML = `<div class="px-4 py-8 text-center text-xs text-slate-400">No recent updates yet.<br>Actions like new bookings, courier assignments, and complaint updates appear here.</div>`;
      return;
    }

    listEl.innerHTML = items.map((n) => {
      const isUnread = !n.readBy.includes(role);
      const tone = TONE_CLS[n.tone] || TONE_CLS.blue;
      return `
        <a href="${FF.esc(n.href || '#')}" data-notif-id="${FF.esc(n.id)}"
           class="flex items-start gap-3 px-4 py-3 hover:bg-slate-50 transition-colors border-b border-slate-100 last:border-b-0 ${isUnread ? 'bg-blue-50/40' : ''}">
          <span class="w-8 h-8 rounded-lg ${tone} grid place-items-center shrink-0 mt-0.5">
            <i data-lucide="${FF.esc(n.icon || 'bell')}" class="w-4 h-4"></i>
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-slate-900 truncate">${FF.esc(n.title)}</span>
              ${isUnread ? '<span class="w-2 h-2 rounded-full bg-royal shrink-0" title="Unread"></span>' : ''}
            </div>
            <p class="text-xs text-slate-500 mt-0.5 leading-snug">${FF.esc(n.detail)}</p>
            <span class="block text-[11px] text-slate-400 mt-1">${FF.date(n.createdAt)}</span>
          </div>
        </a>`;
    }).join('');

    listEl.querySelectorAll('[data-notif-id]').forEach((a) => {
      a.addEventListener('click', () => markOneRead(a.dataset.notifId, role));
    });
    FF.icons();
  }

  // Live database pending-item marks on sidebar nav links
  async function syncSidebarMarks(role) {
    const nav = document.querySelector('#ff-sidebar nav');
    if (!nav) return;

    const setLinkMark = (href, count, color = 'bg-rose-500') => {
      const link = nav.querySelector(`a[href="${href}"]`);
      if (!link) return;
      let pill = link.querySelector('.ff-nav-mark');
      if (!count || count <= 0) {
        if (pill) pill.remove();
        return;
      }
      if (!pill) {
        pill = document.createElement('span');
        pill.className = `ff-nav-mark ml-auto px-2 py-0.5 text-[11px] font-bold rounded-full text-white ${color}`;
        link.appendChild(pill);
      }
      pill.textContent = count > 99 ? '99+' : String(count);
    };

    try {
      if (role === 'CSR' || role === 'Manager') {
        const res = await origApiFetch('/complaints', { query: { limit: 100 }, silent: true });
        const openCount = toList(res).filter((c) => c.status === 'Pending' || c.status === 'Investigating').length;
        setLinkMark('complaints.html', openCount, 'bg-amber-500');
      }
      if (role === 'Courier') {
        const s = FF.session.get();
        const res = await origApiFetch('/parcels', { query: { staff_id: s.staff_id, limit: 100 }, silent: true });
        const activeCount = toList(res).filter((p) => !['Delivered', 'Failed'].includes(p.current_status)).length;
        setLinkMark('courier.html', activeCount, 'bg-royal');
      }
      if (role === 'Customer') {
        const s = FF.session.get();
        const res = await origApiFetch('/parcels', { query: { limit: 100 }, silent: true });
        const mine = toList(res).filter(
          (p) => (p.sender_id === s.customer_id || p.receiver_id === s.customer_id) && !['Delivered', 'Failed'].includes(p.current_status)
        ).length;
        setLinkMark('shipments.html', mine, 'bg-royal');
      }
    } catch (e) {
      /* ignore when offline */
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Staff Availability Pill + Switcher Dropdown (Manager, Courier, CSR)
  // ---------------------------------------------------------------------------
  const ROLE_STAFF_NAME = {
    Manager: 'Manager',
    Courier: 'Courier',
    CSR: 'Customer Service Representative',
  };

  function updateTopbarAvailabilityDot(status, reason) {
    const avatar = document.getElementById('ff-avatar');
    if (!avatar) return;
    avatar.classList.add('relative');
    let dot = document.getElementById('ff-avail-dot');
    if (!dot) {
      dot = document.createElement('span');
      dot.id = 'ff-avail-dot';
      avatar.appendChild(dot);
    }
    const meta = AVAIL_META[status] || AVAIL_META.Available;
    dot.className = `absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white ${meta.dot}`;
    dot.title = status === 'Excused' && reason ? `Excused: ${reason}` : status;
  }

  async function populateStaffMenu(role, menuEl) {
    const s = FF.session.get();
    menuEl.innerHTML = `<div class="px-4 py-3 text-xs text-slate-400">Loading ${FF.esc(role)} accounts…</div>`;
    try {
      const [staffRes, branchRes] = await Promise.all([
        origApiFetch('/staff', { query: { limit: 100 }, silent: true }),
        origApiFetch('/branches', { query: { limit: 100 }, silent: true }).catch(() => []),
      ]);
      rememberStaff(staffRes);
      rememberBranches(branchRes);
      const branchMap = Object.fromEntries(toList(branchRes).map((b) => [b.branch_id, b.branch_name]));
      const expectedRole = ROLE_STAFF_NAME[role];
      const members = toList(staffRes).filter((st) => st.role === expectedRole || (role === 'CSR' && st.role === 'CSR'));
      const me = members.find((st) => Number(st.staff_id) === Number(s.staff_id)) || null;
      const myAvail = me?.availability_status || 'Available';
      const myReason = me?.availability_reason || '';

      if (me) updateTopbarAvailabilityDot(myAvail, myReason);

      menuEl.innerHTML = `
        <div class="px-3.5 py-3 border-b border-slate-100 bg-slate-50/70">
          <div class="flex items-center justify-between mb-2">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">My Availability</span>
            <span id="ff-avail-pill" class="px-2 py-0.5 rounded-full border text-[11px] font-semibold ${(AVAIL_META[myAvail] || AVAIL_META.Available).pill}">${FF.esc(myAvail)}</span>
          </div>
          <div class="grid grid-cols-3 gap-1.5" id="ff-avail-btns">
            ${(['Available', 'Excused', 'Absent']).map((st) => {
              const active = myAvail === st;
              const dot = AVAIL_META[st].dot;
              return `<button type="button" data-avail="${st}"
                class="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-line hover:bg-slate-100'}">
                <span class="w-2 h-2 rounded-full ${dot}"></span>${st}
              </button>`;
            }).join('')}
          </div>
          <div id="ff-excuse-box" class="mt-2.5 ${myAvail === 'Excused' ? '' : 'hidden'}">
            <label for="ff-excuse-input" class="block text-[11px] font-medium text-slate-600 mb-1">Reason for being excused <span class="text-rose-600">*</span></label>
            <input id="ff-excuse-input" type="text" maxlength="250" value="${FF.esc(myReason)}"
              placeholder="e.g., Medical appointment (emailed Manager)"
              class="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-royal">
            <div class="mt-1.5 flex items-center justify-between gap-2">
              <span id="ff-excuse-err" class="text-[11px] text-rose-600"></span>
              <button type="button" id="ff-excuse-save" class="px-2.5 py-1 rounded-lg bg-royal text-white text-xs font-semibold hover:bg-blue-700">Save reason</button>
            </div>
          </div>
        </div>
        <div class="px-3.5 py-2 border-b border-slate-100">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Switch ${FF.esc(role)} Account</div>
        </div>
        <div class="max-h-60 overflow-y-auto py-1">
          ${members.length ? members.map((st) => {
            const active = Number(st.staff_id) === Number(s.staff_id);
            const branch = branchMap[st.branch_id] || `Branch #${st.branch_id}`;
            const stAvail = st.availability_status || 'Available';
            const stDot = (AVAIL_META[stAvail] || AVAIL_META.Available).dot;
            const stReason = stAvail === 'Excused' && st.availability_reason ? ` • ${st.availability_reason}` : '';
            return `
              <button type="button" data-switch-staff="${FF.esc(st.staff_id)}"
                class="w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-slate-50 transition-colors ${active ? 'bg-blue-50/60' : ''}">
                <span class="relative w-8 h-8 rounded-full ${active ? 'bg-royal text-white' : 'bg-slate-200 text-slate-700'} grid place-items-center text-xs font-bold shrink-0">
                  ${FF.esc(initials(st.name))}
                  <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${stDot}" title="${FF.esc(stAvail)}"></span>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm font-semibold text-slate-900 truncate">${FF.esc(st.name)}</span>
                  <span class="block text-xs text-slate-500 truncate">ID #${FF.esc(st.staff_id)} &bull; ${FF.esc(branch)}</span>
                  <span class="block text-[11px] text-slate-500 truncate">${FF.esc(stAvail)}${FF.esc(stReason)}</span>
                </span>
                ${active ? '<i data-lucide="check" class="w-4 h-4 text-royal shrink-0"></i>' : ''}
              </button>`;
          }).join('') : `<div class="px-4 py-3 text-xs text-slate-500">No ${FF.esc(role)} accounts found.</div>`}
        </div>
        <div class="border-t border-slate-100 p-1.5">
          <a href="index.html" id="ff-menu-signout" class="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50">
            <i data-lucide="log-out" class="w-3.5 h-3.5"></i> Sign out to login screen
          </a>
        </div>`;

      // Availability handlers
      let savingAvail = false;
      const saveAvailability = async (nextStatus, reasonText) => {
        if (!me || savingAvail) return;
        savingAvail = true;
        menuEl.querySelectorAll('[data-avail], #ff-excuse-save').forEach((el) => { el.disabled = true; });
        try {
          const payload = {
            availability_status: nextStatus,
            availability_reason: nextStatus === 'Excused' ? reasonText : null,
          };
          const updated = await origApiFetch('/staff/' + me.staff_id, {
            method: 'PATCH',
            body: payload,
            success: `Status updated to ${nextStatus}`,
          });
          rememberStaff([updated]);
          updateTopbarAvailabilityDot(updated.availability_status, updated.availability_reason);
          await populateStaffMenu(role, menuEl);
        } finally {
          savingAvail = false;
          menuEl.querySelectorAll('[data-avail], #ff-excuse-save').forEach((el) => { el.disabled = false; });
        }
      };

      menuEl.querySelectorAll('[data-avail]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const chosen = btn.dataset.avail;
          const excuseBox = menuEl.querySelector('#ff-excuse-box');
          if (chosen === 'Excused') {
            excuseBox.classList.remove('hidden');
            menuEl.querySelectorAll('[data-avail]').forEach((b) => {
              const on = b.dataset.avail === 'Excused';
              b.className = `flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-line hover:bg-slate-100'}`;
            });
            menuEl.querySelector('#ff-excuse-input').focus();
          } else {
            excuseBox.classList.add('hidden');
            saveAvailability(chosen, '');
          }
        });
      });

      const saveExcuseBtn = menuEl.querySelector('#ff-excuse-save');
      if (saveExcuseBtn) {
        saveExcuseBtn.addEventListener('click', () => {
          const inp = menuEl.querySelector('#ff-excuse-input');
          const errEl = menuEl.querySelector('#ff-excuse-err');
          const reason = inp.value.trim();
          if (!reason) {
            errEl.textContent = 'Please enter a reason.';
            inp.focus();
            return;
          }
          errEl.textContent = '';
          saveAvailability('Excused', reason);
        });
      }

      menuEl.querySelectorAll('[data-switch-staff]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextId = Number(btn.dataset.switchStaff);
          FF.session.loginStaff(role, nextId);
          location.reload();
        });
      });
      const out = menuEl.querySelector('#ff-menu-signout');
      if (out) out.addEventListener('click', () => FF.session.signOut());
      FF.icons();
    } catch (e) {
      menuEl.innerHTML = `<div class="px-4 py-3 text-xs text-rose-600">Could not load staff list. Check that the backend server is running.</div>`;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Wrap FF.mountShell to inject Bell + Staff Switcher into #ff-topbar
  // ---------------------------------------------------------------------------
  const origMountShell = FF.mountShell;
  FF.mountShell = function (opts = {}) {
    const session = origMountShell.apply(this, arguments);
    const role = FF.session.get().role;
    const userAnchor = document.getElementById('ff-user');
    if (!userAnchor) return session;

    const rightWrap = document.createElement('div');
    rightWrap.className = 'flex items-center gap-2';
    userAnchor.parentNode.insertBefore(rightWrap, userAnchor);

    // Notification Bell + Dropdown
    const notifWrap = document.createElement('div');
    notifWrap.className = 'relative';
    notifWrap.innerHTML = `
      <button type="button" id="ff-notif-btn" aria-label="Notifications" aria-expanded="false"
        class="relative w-10 h-10 rounded-full border border-line bg-white hover:bg-slate-100 grid place-items-center text-slate-600 transition-colors">
        <i data-lucide="bell" class="w-4 h-4"></i>
        <span id="ff-notif-badge" class="hidden absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold grid place-items-center">0</span>
      </button>
      <div id="ff-notif-menu" class="hidden absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-line overflow-hidden z-50">
        <div class="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <span class="text-sm font-bold text-slate-900">Notifications</span>
          <button type="button" id="ff-notif-readall" class="text-xs font-semibold text-royal hover:underline">Mark all read</button>
        </div>
        <div id="ff-notif-list" class="max-h-80 overflow-y-auto"></div>
      </div>`;
    rightWrap.appendChild(notifWrap);

    // Account Pill + Staff Switcher Dropdown (for Manager, Courier, CSR)
    const accountWrap = document.createElement('div');
    accountWrap.className = 'relative';
    rightWrap.appendChild(accountWrap);
    accountWrap.appendChild(userAnchor);

    let staffMenu = null;
    if (role !== 'Customer') {
      userAnchor.setAttribute('role', 'button');
      userAnchor.setAttribute('aria-haspopup', 'true');
      userAnchor.setAttribute('aria-expanded', 'false');
      userAnchor.classList.add('cursor-pointer', 'border', 'border-transparent', 'hover:border-line');
      userAnchor.insertAdjacentHTML(
        'beforeend',
        '<i data-lucide="chevron-down" class="w-4 h-4 text-slate-400 hidden sm:block"></i>'
      );

      staffMenu = document.createElement('div');
      staffMenu.id = 'ff-staff-menu';
      staffMenu.className = 'hidden absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-line overflow-hidden z-50';
      accountWrap.appendChild(staffMenu);

      // Show current staff member's availability dot on initial load
      FF.currentUser().then((u) => {
        if (u && u.record) {
          rememberStaff([u.record]);
          updateTopbarAvailabilityDot(u.record.availability_status || 'Available', u.record.availability_reason || '');
        }
      });

      userAnchor.addEventListener('click', (e) => {
        e.preventDefault();
        const opening = staffMenu.classList.contains('hidden');
        notifMenu.classList.add('hidden');
        notifBtn.setAttribute('aria-expanded', 'false');
        staffMenu.classList.toggle('hidden', !opening);
        userAnchor.setAttribute('aria-expanded', String(opening));
        if (opening) populateStaffMenu(role, staffMenu);
      });
    }

    const notifBtn = document.getElementById('ff-notif-btn');
    const notifMenu = document.getElementById('ff-notif-menu');
    notifBtn.addEventListener('click', () => {
      const opening = notifMenu.classList.contains('hidden');
      if (staffMenu) {
        staffMenu.classList.add('hidden');
        userAnchor.setAttribute('aria-expanded', 'false');
      }
      notifMenu.classList.toggle('hidden', !opening);
      notifBtn.setAttribute('aria-expanded', String(opening));
      if (opening) renderNotifUI();
    });

    document.getElementById('ff-notif-readall').addEventListener('click', () => markAllRead(role));

    // Close open dropdowns when clicking outside or pressing Escape
    document.addEventListener('click', (e) => {
      if (!notifWrap.contains(e.target)) {
        notifMenu.classList.add('hidden');
        notifBtn.setAttribute('aria-expanded', 'false');
      }
      if (staffMenu && !accountWrap.contains(e.target)) {
        staffMenu.classList.add('hidden');
        userAnchor.setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        notifMenu.classList.add('hidden');
        notifBtn.setAttribute('aria-expanded', 'false');
        if (staffMenu) {
          staffMenu.classList.add('hidden');
          userAnchor.setAttribute('aria-expanded', 'false');
        }
      }
    });

    renderNotifUI();
    syncSidebarMarks(role);
    FF.icons();
    return session;
  };
})();