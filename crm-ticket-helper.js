// ==UserScript==
// @name         Wizz Ticket Helper
// @namespace    http://tampermonkey.net
// @version      4.27
// @description  Unified draggable Customer Ticket popout menu (auto-logs opened/created/printed tickets matched to Technician or My Name, defaults store from CRM account-store, option to disable Customer Copy, CRM charge-form syncing, per-ticket drafts & disclaimers, Recent History restore, Chart.js report), independent right-edge Transfer Form drawer (Alt+Shift+T, Scan_0005 + ATTN rail accessible outside tickets), and right-edge Build Ticket drawer (Alt+Shift+B, From Stock 3/page sheets, Saved Build Kits/Presets, camera/USB barcode scanner, JSON import/export). Includes draggable Autoscale & Photos popup, signature bridge, WizzMail, theme sync, and resilient SPA sync.
// @author       You
// @match        https://crm.thewizzcomputers.com/*
// @run-at       document-start
// @noframes
// @grant        GM_xmlhttpRequest
// @connect      localhost
// @connect      127.0.0.1
// ==/UserScript==
(function() {
    'use strict';

    // Add new updates at the top of this string whenever you bump @version, then push to Git:
    const UPDATE_LOG = `
v4.27 - Compact Update Changelog
- Added unobtrusive bottom-left update changelog card on version upgrades
- Collapses older history by default so it never hogs the screen
- Reopen anytime via Tools -> What's New

v4.26 - Customer Copy & Auto-Log Controls
- Added Disable Customer Copy toggle for full-page single Tech form printing
- Added Auto-Log JSON Scope cycling & CRM account-store auto-detection
`;

    if (typeof window.__WIZZ_HELPER_DESTROY__ === 'function') {
        try { window.__WIZZ_HELPER_DESTROY__(); } catch (_) {}
    }

    // ============================================================ SECTION 1: Config, Constants & Core Helpers
    const NOTICE_MS = 10000;
    const CHANGELOG_SEEN_KEY = 'tm_wizz_seen_changelog_ver_v1';
    const DEFAULT_BRIDGE_PORT = '8787';
    const BRIDGE_PORT_KEY = 'tm_sig_bridge_port_v1';
    const SYNC_MODE_KEY = 'tm_wizz_sync_mode_v1';
    const AUTOSCALE_PREF_KEY = 'tm_wizz_autoscale_v1';
    const AUTOSCALE_PRESET_KEY = 'tm_wizz_autoscale_preset_v1';
    const AUTOSCALE_POS_KEY = 'tm_wizz_autoscale_pos_v1';
    const BUILD_QUEUE_KEY = 'tm_wizz_build_queue_v1';
    const BUILD_DRAFT_KEY = 'tm_wizz_build_stock_draft_v1';
    const BUILD_EDGE_POS_KEY = 'tm_wizz_build_edge_pos_v1';
    const BUILD_EXPANDED_KEY = 'tm_wizz_build_expanded_v1';
    const TRANSFER_EDGE_POS_KEY = 'tm_wizz_transfer_edge_pos_v1';
    const TRANSFER_EXPANDED_KEY = 'tm_wizz_transfer_expanded_v1';
    const TRANSFER_STANDALONE_DRAFT_KEY = 'tm_wizz_transfer_standalone_draft_v1';
    const TICKET_DRAFTS_KEY = 'tm_wizz_ticket_drafts_v1';
    const STOCK_PRESETS_KEY = 'tm_wizz_stock_presets_v1';
    const RECENT_RECORDS_KEY = 'tm_wizz_recent_records_v1';
    const MY_NAME_KEY = 'tm_wizz_my_name_v1';
    const MY_STORE_KEY = 'tm_wizz_my_store_v1';
    const DEFAULT_ASSIGNED_STORE = 'Penal';
    const DISABLE_CUSTOMER_COPY_KEY = 'tm_wizz_disable_customer_copy_v1';
    const AUTO_LOG_SCOPE_KEY = 'tm_wizz_auto_log_scope_v1';
    const PASSIVE_RECORD_ACTIONS = new Set(['opened', 'created', 'auto-saved', 'stock-draft', 'stock-queued', 'logged']);
    const AUTO_LOG_SCOPE_LABELS = {
        matched: 'Tech / Me',
        mine: 'Mine Only',
        all: 'All Open',
        off: 'Manual',
    };
    const MAX_SAVED_TICKET_DRAFTS = 30;
    const MAX_RECENT_RECORDS = 50;
    const DEFAULT_BUILD_EDGE_BOTTOM = 165;
    const DEFAULT_TRANSFER_EDGE_BOTTOM = 242;
    const STOCK_TICKETS_PER_PAGE = 3;
    const STOCK_BUILD_TYPE_OPTIONS = [
        'New Stock System Build',
        'Stock Part Replacement',
        'Stock Upgrade / Refurbish',
        'Warranty Stock Swap',
    ];
    // Purge any legacy browser-stored email config so WizzMail only lives on the local signer
    try {
        [
            'tm_wizz_work_email_v1',
            'tm_wizz_work_email_client_v1',
            'tm_wizz_webmail_url_v1',
            'tm_wizz_smtp_host_v1',
            'tm_wizz_smtp_port_v1',
        ].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} });
    } catch (_) {}

    const AUTOSCALE_PRESETS = {
        autoscale: { label: 'Autoscale (Default · Max 1224px)', maxDim: 1224, formScale: 1.5, widthOverride: 0 },
        compact:   { label: 'Compact Card (278×360)', maxDim: 640, formScale: 1.0, widthOverride: 278 },
        standard:  { label: 'Standard 1× (816×1056)', maxDim: 1056, formScale: 1.0, widthOverride: 0 },
        print2x:   { label: 'High-Res 2× (1632×2112)', maxDim: 2112, formScale: 2.0, widthOverride: 0 },
    };

    const BRANCH_OPTIONS = [
        "Port of Spain",
        "Tunapuna",
        "San Fernando",
        "Chaguanas",
        "Penal",
        "Pt. Lisas",
        "Couva",
        "Pennywise Plaza"
    ];

    const PRIORITY_OPTIONS = ["Low", "Medium", "High", "Urgent"];

    const REQUEST_TYPE_OPTIONS = [
        "Technical support",
        "Repair / diagnostics",
        "Warranty enquiry",
        "Upgrade / custom build",
        "Order / invoice question"
    ];

    const CATEGORY_OPTIONS = [
        "Laptops & desktops",
        "Printers & scanners",
        "Networking & Wi-Fi",
        "POS systems",
        "CCTV & security",
        "Components & upgrades",
        "Software & setup",
        "General enquiry"
    ];

    const TECHNICIAN_OPTIONS = [
        "Unassigned",
        "Brandon Ramkahalawan",
        "Christian George",
        "Elijah Edwards",
        "Israel Mangaroo",
        "Jamaal Hosein",
        "John Moyne",
        "John Solomon",
        "Kevin Victory",
        "Khamir Hosein",
        "Kyle Caton",
        "Michael Francis",
        "Pt Lisas",
        "Ricki Chadeesingh",
        "Ross Ramkumar",
        "Ryan Julien",
        "Sanjay Ramjattan",
        "Steven Broderick",
        "Sylvan Maharaj",
        "Test Tech",
        "Victor Redman",
        "Zafir Mohammed"
    ];

    const REPAIR_DISCLAIMERS = [
        // --- Laptops & desktops (existing defaults) ---
        {
            key: "general",
            categories: ["Laptops & desktops"],
            title: "General Repair Disclaimer",
            description: "Hidden faults, data backup responsibility, and unrelated failures.",
            points: [
                "Devices may have pre-existing or hidden faults not detectable before repair.",
                "Repair involves risk of data loss, reduced functionality, cosmetic damage, or total failure.",
                "I understand that data backup is my responsibility.",
                "The Wizz Computers LTD is not responsible for future or unrelated failures."
            ]
        },
        {
            key: "screen",
            categories: ["Laptops & desktops"],
            title: "Screen Repair Disclaimer",
            description: "Fragile display glass, removal cracking risk, and replacement fees.",
            points: [
                "Some screens are extremely fragile.",
                "Screen removal carries a risk of cracking or failure, even with professional care.",
                "If a screen breaks due to inherent risk, replacement costs may apply.",
                "Minor display imperfections may occur and are considered normal."
            ]
        },
        {
            key: "board",
            categories: ["Laptops & desktops"],
            title: "Board / Logic Board Repair Disclaimer",
            description: "High-heat micro-soldering risks and non-guaranteed outcomes.",
            points: [
                "Board repairs require specialized tools and excessive heat.",
                "There is a risk of permanent damage or complete device failure.",
                "Board repair success is not guaranteed, and fees may apply regardless of outcome.",
                "Long-term reliability cannot be guaranteed."
            ]
        },

        // --- Printers & scanners ---
        {
            key: "printer-ink",
            categories: ["Printers & scanners"],
            title: "Printer Ink / Toner Supply Disclaimer",
            description: "Customer must supply working ink/toner for diagnosis and test prints.",
            points: [
                "Customers must provide working ink cartridges, toner, or sufficient ink levels to perform diagnosis and test prints.",
                "Printhead cleaning, nozzle checks, and alignment tests require an active ink supply and may consume existing ink.",
                "The Wizz Computers LTD is not responsible for clogged/dried printheads or pre-existing ink system faults.",
                "If ink or toner is not provided, diagnosis may be limited and additional testing or supply fees may apply."
            ]
        },
        {
            key: "printer-mech",
            categories: ["Printers & scanners"],
            title: "Printer & Scanner Hardware Disclaimer",
            description: "Pickup rollers, fusers, scanner optics, and fragile ribbon cables.",
            points: [
                "Printers and scanners contain delicate gears, pickup rollers, fusers, and flat optical ribbon cables.",
                "Disassembly may reveal pre-existing mechanical wear, full waste-ink pads, or sensor failures.",
                "The Wizz Computers LTD is not responsible for future paper-jam, cartridge chip, or unrelated failures."
            ]
        },

        // --- Networking & Wi-Fi ---
        {
            key: "network-config",
            categories: ["Networking & Wi-Fi"],
            title: "Networking & Wi-Fi Disclaimer",
            description: "Config resets, firmware updates, ISP limits, and cabling dependencies.",
            points: [
                "Diagnostics or firmware updates may require resetting routers, access points, or switches to factory defaults.",
                "I understand that backing up custom Wi-Fi SSIDs, passwords, port-forwarding, and VPN rules is my responsibility.",
                "Final throughput and wireless coverage depend on ISP service, cabling quality, and building interference.",
                "The Wizz Computers LTD is not responsible for third-party ISP outages or future network drops."
            ]
        },

        // --- POS systems ---
        {
            key: "pos-data",
            categories: ["POS systems"],
            title: "POS System & Database Disclaimer",
            description: "POS database backup, receipt/cash-drawer peripherals, and downtime.",
            points: [
                "POS terminals, receipt printers, barcode scanners, and cash drawers may carry hidden hardware or cable faults.",
                "I understand that backing up POS sales databases, inventory records, and software licenses is my responsibility.",
                "OS or driver updates may affect third-party POS integrations and require software vendor reconfiguration.",
                "The Wizz Computers LTD is not responsible for business downtime, lost sales records, or unrelated peripheral failures."
            ]
        },

        // --- CCTV & security ---
        {
            key: "cctv-storage",
            categories: ["CCTV & security"],
            title: "CCTV & Security Storage Disclaimer",
            description: "Recorded footage retention, DVR/NVR drive health, and cabling.",
            points: [
                "DVR/NVR servicing, firmware resets, or storage diagnostics carry a risk of recorded video footage loss.",
                "I understand that exporting or backing up important security footage prior to service is my responsibility.",
                "Camera signal stability depends on existing coaxial/Ethernet cabling, BNC/RJ45 ends, and power supplies.",
                "The Wizz Computers LTD is not responsible for pre-existing HDD bad sectors, blind spots, or missed recordings."
            ]
        },

        // --- Components & upgrades ---
        {
            key: "components-fit",
            categories: ["Components & upgrades"],
            title: "Components & Upgrades Disclaimer",
            description: "ESD/pin sensitivity, BIOS updates, and existing hardware compatibility.",
            points: [
                "Installing or testing CPUs, GPUs, RAM, PSUs, or storage involves delicate pins, sockets, and ESD-sensitive circuitry.",
                "Pre-existing instability in a customer's motherboard or power supply may cause boot failure or component damage.",
                "BIOS updates or OS/driver reconfiguration may be required for new part compatibility and carry inherent risk.",
                "I understand that data backup is my responsibility and compatibility cannot be guaranteed with worn legacy parts."
            ]
        },

        // --- Software & setup ---
        {
            key: "software-license",
            categories: ["Software & setup"],
            title: "Software, OS & Accounts Disclaimer",
            description: "OS reloads, data backup responsibility, and valid licenses/logins.",
            points: [
                "OS installations, malware removal, and system resets carry risk of data loss or removal of installed programs.",
                "I understand that backing up personal files, emails, and bookmarks before software service is my responsibility.",
                "Customers must provide valid product keys, Microsoft/Apple/software logins, and recovery access when needed.",
                "The Wizz Computers LTD is not responsible for unlicensed software restrictions, cloud lockouts, or future infections."
            ]
        },

        // --- General enquiry ---
        {
            key: "enquiry-general",
            categories: ["General enquiry"],
            title: "General Service & Enquiry Disclaimer",
            description: "Inspection limits, data backup responsibility, and pre-existing faults.",
            points: [
                "Items submitted for inspection or troubleshooting may have hidden or pre-existing faults not immediately visible.",
                "I understand that backing up any stored data prior to testing or service is my responsibility.",
                "Diagnostic or handling fees may apply if repairs are declined or replacement parts cannot be sourced."
            ]
        }
    ];

    function normalizeDisclaimerCategory(category) {
        const clean = String(category || '').trim().toLowerCase();
        if (!clean) return 'Laptops & desktops';
        const exact = CATEGORY_OPTIONS.find((c) => c.toLowerCase() === clean);
        return exact || 'Laptops & desktops';
    }

    function getDisclaimersForCategory(category, includeAll = false) {
        if (includeAll) return REPAIR_DISCLAIMERS;
        const normalized = normalizeDisclaimerCategory(category);
        const matches = REPAIR_DISCLAIMERS.filter((d) => Array.isArray(d.categories) && d.categories.includes(normalized));
        return matches.length ? matches : REPAIR_DISCLAIMERS.filter((d) => Array.isArray(d.categories) && d.categories.includes('Laptops & desktops'));
    }

    const SIGNATURE_SLOT_LABELS = {
        customer: 'Customer',
        personnel: 'Wizz Personnel',
    };

    function getActiveSignatureSlots() {
        return ['customer', 'personnel'];
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeNotProvidedText(val) {
        const cleaned = String(val == null ? '' : val).trim();
        if (!cleaned) return '';
        return /^not\s+provided$/i.test(cleaned) ? 'N/A' : cleaned;
    }

    function normalizeBranchName(raw) {
        const cleaned = String(raw || '').trim();
        if (!cleaned) return '';
        const lower = cleaned.toLowerCase().replace(/\s+/g, ' ');
        if (lower === 'pt lisas' || lower === 'point lisas' || lower === 'pt. lisas') return 'Pt. Lisas';
        if (lower === 'pennywise' || lower === 'pennywise plaza') return 'Pennywise Plaza';
        const exact = BRANCH_OPTIONS.find((b) => b.toLowerCase() === lower);
        return exact || cleaned;
    }

    function isTransferActive(data) {
        if (!data || data.hideAttBox) return false;
        const fromB = normalizeBranchName(data.branch || '');
        const toB = normalizeBranchName(data.toBranch || '');
        const att = String(data.sentToTechnician || '').trim();
        const hasDest = Boolean(toB && toB !== fromB);
        const hasAtt = Boolean(att && att.toLowerCase() !== 'unassigned');
        return hasDest || hasAtt;
    }

    function isComplicatedRepair(data) {
        if (!data) return false;
        const priority = String(data.priority || '').trim().toLowerCase();
        if (priority === 'high' || priority === 'urgent') return true;
        const text = (data.subject || '') + ' ' + (data.description || '') + ' ' + (data.workDone || '');
        return /\b(board|logic|motherboard|screen|lcd|oled|display|hinge|liquid|water|spill|short|micro|ic|no power|dead|burn|corrosion)\b/i.test(text);
    }

    function needsPrintDisclaimerPrompt(data) {
        const list = Array.isArray(data && data.disclaimers) ? data.disclaimers : [];
        if (list.length === 0) return true;
        const cat = normalizeDisclaimerCategory(data && data.category);
        if (cat === 'Laptops & desktops' && isComplicatedRepair(data) && !list.includes('screen') && !list.includes('board')) {
            return true;
        }
        return false;
    }

    function hasTransferClues(data) {
        if (!data) return false;
        const fromB = normalizeBranchName(data.branch || '');
        const toB = normalizeBranchName(data.toBranch || '');
        const att = String(data.sentToTechnician || '').trim();
        if ((toB && toB !== fromB) || (att && att.toLowerCase() !== 'unassigned')) return true;
        const text = (data.subject || '') + ' ' + (data.description || '') + ' ' + (data.workDone || '');
        return /\b(transfer|send to|sent to|dispatch|driver|pt\.?\s*lisas|chaguanas|san fernando|port of spain|tunapuna|penal|couva|pennywise|head office)\b/i.test(text);
    }

    const printedTickets = new Set();

    function bridgeHttpRequest(method, url, bodyObj, timeoutMs) {
        return new Promise((resolve, reject) => {
            const payload = bodyObj ? JSON.stringify(bodyObj) : undefined;
            const reqTimeout = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 3500;
            const makeHttpErr = (status, rawText) => {
                let msg = 'HTTP ' + status;
                try {
                    const parsed = JSON.parse(rawText || '{}');
                    if (parsed && parsed.error) msg = String(parsed.error);
                } catch (_) {}
                const err = new Error(msg);
                err.isHttpError = true;
                return err;
            };
            if (typeof GM_xmlhttpRequest === 'function') {
                GM_xmlhttpRequest({
                    method,
                    url,
                    timeout: reqTimeout,
                    headers: payload ? { 'Content-Type': 'application/json' } : { 'Cache-Control': 'no-cache' },
                    data: payload,
                    onload: (resp) => {
                        if (resp.status >= 200 && resp.status < 300) {
                            try { resolve(JSON.parse(resp.responseText || '{}')); } catch { resolve({}); }
                        } else {
                            reject(makeHttpErr(resp.status, resp.responseText));
                        }
                    },
                    onerror: () => reject(new Error('Bridge unreachable')),
                    ontimeout: () => reject(new Error('Bridge timeout')),
                });
                return;
            }
            fetch(url, {
                method,
                headers: payload ? { 'Content-Type': 'application/json' } : undefined,
                body: payload,
            })
                .then(async (r) => {
                    if (r.ok) return r.json();
                    const txt = await r.text().catch(() => '');
                    throw makeHttpErr(r.status, txt);
                })
                .then(resolve)
                .catch(reject);
        });
    }

    function getActiveBridgePort() {
        try {
            const raw = String(localStorage.getItem(BRIDGE_PORT_KEY) || '').replace(/[^\d]/g, '');
            const n = Number(raw);
            if (Number.isInteger(n) && n > 0 && n <= 65535) return String(n);
        } catch (_) {}
        return DEFAULT_BRIDGE_PORT;
    }

    function openExternalUrlSafe(url) {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    function openBridgeReportPage() {
        const port = getActiveBridgePort();
        openExternalUrlSafe('http://127.0.0.1:' + port + '/report');
    }

    async function bridgeApiCall(method, path, bodyObj, timeoutMs) {
        const port = getActiveBridgePort();
        const hosts = ['127.0.0.1', 'localhost'];
        let lastErr = null;
        for (const h of hosts) {
            try {
                return await bridgeHttpRequest(method, 'http://' + h + ':' + port + path, bodyObj, timeoutMs || 4000);
            } catch (err) {
                lastErr = err;
                if (err && err.isHttpError) throw err;
            }
        }
        throw lastErr || new Error('Bridge unreachable on :' + port);
    }

    function matchKnownTechName(rawVal) {
        const clean = String(rawVal || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '';
        const lower = clean.toLowerCase();
        if (lower === 'unassigned') return 'Unassigned';
        const candidates = TECHNICIAN_OPTIONS.filter((t) => t && t !== 'Unassigned');
        const exact = candidates.find((t) => t.toLowerCase() === lower);
        if (exact) return exact;
        const personCandidates = candidates.filter((t) => t !== 'Pt Lisas');
        const qTokens = lower.replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
        if (!qTokens.length) return clean;
        const tokenMatches = personCandidates.filter((opt) => {
            const cTokens = opt.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
            if (!cTokens.length) return false;
            if (qTokens.length === 1) {
                return qTokens[0].length >= 3 && (cTokens[0] === qTokens[0] || cTokens[cTokens.length - 1] === qTokens[0]);
            }
            return qTokens.every((qt, idx) => cTokens[idx] && cTokens[idx].startsWith(qt));
        });
        return tokenMatches.length === 1 ? tokenMatches[0] : clean;
    }

    function doesPersonMatchName(candidateVal, queryVal) {
        const cand = String(candidateVal || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const query = String(queryVal || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!cand || !query || cand === 'unassigned') return false;
        if (cand === query) return true;
        const cTokens = cand.replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
        const qTokens = query.replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
        if (!cTokens.length || !qTokens.length) return false;
        if (cTokens[0] === qTokens[0] && (qTokens.length === 1 || cTokens.length === 1)) return true;
        if (cTokens.length >= 2 && qTokens.length >= 2 && cTokens[0] === qTokens[0] && cTokens[1] === qTokens[1]) return true;
        return cand.includes(query) || (cand.length >= 4 && query.includes(cand));
    }

    let lastSyncedBridgeProfileName = '';
    function getMyProfileName() {
        let saved = '';
        try { saved = String(localStorage.getItem(MY_NAME_KEY) || '').trim(); } catch (_) {}
        const domName = typeof readTechName === 'function' ? readTechName() : '';
        return matchKnownTechName(saved || domName) || saved || domName || '';
    }

    function pushProfileNameToBridge(nameVal) {
        const clean = String(nameVal || '').trim();
        if (!clean || clean === lastSyncedBridgeProfileName) return;
        lastSyncedBridgeProfileName = clean;
        bridgeApiCall('POST', '/api/profile', { myName: clean }, 2500).catch(() => {
            lastSyncedBridgeProfileName = '';
        });
    }

    function setMyProfileName(nameVal, syncToBridge = true) {
        const raw = String(nameVal || '').replace(/\s+/g, ' ').trim();
        const canonical = raw ? (matchKnownTechName(raw) || raw) : '';
        try {
            if (canonical) localStorage.setItem(MY_NAME_KEY, canonical);
            else localStorage.removeItem(MY_NAME_KEY);
        } catch (_) {}
        if (syncToBridge && canonical) pushProfileNameToBridge(canonical);
        return canonical;
    }

    function syncMyProfileNameFromDom() {
        const domName = typeof readTechName === 'function' ? readTechName() : '';
        const canonicalDom = domName ? (matchKnownTechName(domName) || domName) : '';
        if (canonicalDom) {
            let existing = '';
            try { existing = String(localStorage.getItem(MY_NAME_KEY) || '').trim(); } catch (_) {}
            if (!existing || doesPersonMatchName(existing, canonicalDom)) {
                try { localStorage.setItem(MY_NAME_KEY, canonicalDom); } catch (_) {}
            }
            const activeName = getMyProfileName();
            if (activeName) pushProfileNameToBridge(activeName);
            return activeName;
        }
        const saved = getMyProfileName();
        if (saved) pushProfileNameToBridge(saved);
        return saved;
    }

    function readAssignedStoreFromDom() {
        try {
            const storeEls = document.querySelectorAll('.account-store, p.account-store, [class*="account-store"]');
            for (const el of storeEls) {
                if (!el) continue;
                const txt = String(el.textContent || el.innerText || '').replace(/\s+/g, ' ').trim();
                const m = txt.match(/Assigned\s+store\s*:\s*([^·\n]+)/i);
                if (m && m[1]) {
                    const norm = normalizeBranchName(m[1]);
                    if (norm) return norm;
                }
                const strongs = el.querySelectorAll('strong');
                if (strongs.length >= 2) {
                    const norm = normalizeBranchName(strongs[strongs.length - 1].textContent || '');
                    if (norm) return norm;
                }
            }
        } catch (_) {}
        return '';
    }

    function getAssignedStoreDefault() {
        const domStore = readAssignedStoreFromDom();
        if (domStore) return domStore;
        try {
            const saved = normalizeBranchName(localStorage.getItem(MY_STORE_KEY) || '');
            if (saved) return saved;
        } catch (_) {}
        return DEFAULT_ASSIGNED_STORE;
    }

    function syncAssignedStoreFromDom() {
        const domStore = readAssignedStoreFromDom();
        if (domStore) {
            try { localStorage.setItem(MY_STORE_KEY, domStore); } catch (_) {}
            return domStore;
        }
        return getAssignedStoreDefault();
    }

    function getDisableCustomerCopyPref() {
        try {
            return localStorage.getItem(DISABLE_CUSTOMER_COPY_KEY) === 'true';
        } catch (_) {
            return false;
        }
    }

    function setDisableCustomerCopyPref(disabled) {
        const next = Boolean(disabled);
        try {
            localStorage.setItem(DISABLE_CUSTOMER_COPY_KEY, next ? 'true' : 'false');
        } catch (_) {}
        return next;
    }

    function isCustomerCopyDisabled(data) {
        if (data && data.disableCustomerCopy !== undefined) {
            return Boolean(data.disableCustomerCopy);
        }
        return getDisableCustomerCopyPref();
    }

    function getAutoLogScope() {
        try {
            const raw = String(localStorage.getItem(AUTO_LOG_SCOPE_KEY) || '').trim().toLowerCase();
            if (raw === 'matched' || raw === 'mine' || raw === 'all' || raw === 'off') return raw;
        } catch (_) {}
        return 'matched';
    }

    function setAutoLogScope(nextScope) {
        const clean = (nextScope === 'mine' || nextScope === 'all' || nextScope === 'off') ? nextScope : 'matched';
        try { localStorage.setItem(AUTO_LOG_SCOPE_KEY, clean); } catch (_) {}
        return clean;
    }

    function shouldAutoLogRecord(payload, scopeOverride) {
        const scope = scopeOverride || getAutoLogScope();
        if (scope === 'off') return false;
        if (scope === 'all') return true;
        const p = payload && typeof payload === 'object' ? payload : {};
        const myName = getMyProfileName();
        const tech = String(p.techAssigned || '').trim();
        const sentTo = String(p.sentToTechnician || '').trim();
        const loggedBy = String(p.loggedBy || '').trim();
        const hasTech = Boolean(tech && tech.toLowerCase() !== 'unassigned');
        const hasSentTo = Boolean(sentTo && sentTo.toLowerCase() !== 'unassigned');
        if (scope === 'mine') {
            if (!myName) return false;
            return Boolean(
                doesPersonMatchName(tech, myName) ||
                doesPersonMatchName(sentTo, myName) ||
                (!hasTech && doesPersonMatchName(loggedBy, myName))
            );
        }
        // 'matched' (default): logs if matched to any assigned technician OR my name
        return Boolean(hasTech || hasSentTo || (myName && doesPersonMatchName(loggedBy, myName)));
    }

    function loadLocalRecords() {
        try {
            const raw = localStorage.getItem(RECENT_RECORDS_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function saveLocalRecords(list) {
        try {
            const trimmed = (Array.isArray(list) ? list : []).slice(0, MAX_RECENT_RECORDS);
            localStorage.setItem(RECENT_RECORDS_KEY, JSON.stringify(trimmed));
        } catch (_) {}
    }

    function buildRecordPayloadFromData(data, action, extra) {
        const d = data && typeof data === 'object' ? data : {};
        const ext = extra && typeof extra === 'object' ? extra : {};
        const isStock = d.buildSource === 'stock';
        const mode = isStock ? 'stock' : (d.ticketCategory === 'build' ? 'build' : 'customer');
        const rawTicketId = String(d.ticketId || '').trim();
        const ticketId = rawTicketId || (isStock ? 'STK' : (d._standaloneTransfer ? 'TRF' : 'WZ'));
        const recordKeyId = rawTicketId || String(d._draftUid || '').trim() || (isStock ? 'STK' : ('TRF-' + Date.now().toString(36).toUpperCase()));
        const signedSlots = d.signatures && typeof d.signatures === 'object'
            ? Object.keys(d.signatures).filter((k) => Boolean(d.signatures[k]))
            : [];
        const equipmentList = sanitizeEquipmentItems(d.equipmentItems)
            .filter((item) => item.checked || item.model.trim() || item.serial.trim());
        const equipmentSummary = summarizeEquipmentItems(equipmentList);
        const resolvedDevice = String(d.device || '').trim() || equipmentSummary.deviceSummary;
        const resolvedSerial = String(d.serial || '').trim() || equipmentSummary.serialSummary || 'N/A';
        const parts = sanitizeBuildParts(d.buildParts).filter((p) => p.part.trim() || p.serial.trim() || p.price.trim());
        const nowIso = new Date().toISOString();
        const myName = getMyProfileName() || matchKnownTechName(d.loggedBy || '');
        const rawTech = String(d.techAssigned || '').trim();
        const crmAssignee = matchKnownTechName(d.crmAssignee !== undefined ? d.crmAssignee : rawTech) || rawTech || 'Unassigned';
        const resolvedTech = (crmAssignee && crmAssignee.toLowerCase() !== 'unassigned')
            ? crmAssignee
            : (myName || 'Unassigned');
        const sentToTech = matchKnownTechName(d.sentToTechnician || '') || String(d.sentToTechnician || '').trim();
        const replaceRecordKey = String(ext.replaceRecordKey || d.replaceRecordKey || '').trim();
        const payload = {
            recordKey: mode + ':' + recordKeyId,
            ticketId,
            mode,
            buildSource: isStock ? 'stock' : 'customer',
            ticketCategory: d.ticketCategory || (isStock ? 'build' : 'customer'),
            buildType: String(d.buildType || '').trim(),
            customer: String(d.customer || (isStock ? 'From Stock' : 'Walk-in Customer')).trim(),
            phone: String(d.phone || '').trim(),
            email: String(d.email || '').trim(),
            branch: String(d.branch || '').trim(),
            toBranch: String(d.toBranch || '').trim(),
            techAssigned: resolvedTech,
            crmAssignee: crmAssignee || 'Unassigned',
            loggedBy: myName || (resolvedTech !== 'Unassigned' ? resolvedTech : ''),
            sentToTechnician: sentToTech,
            hideAttBox: Boolean(d.hideAttBox),
            category: String(d.category || (isStock ? 'Stock Build' : '')).trim(),
            device: resolvedDevice,
            serial: resolvedSerial,
            equipmentItems: equipmentList,
            subject: String(d.subject || '').trim(),
            description: String(d.description || '').trim(),
            workDone: String(d.workDone || '').trim(),
            chargeNote: String(d.chargeNote || '').trim(),
            disclaimers: Array.isArray(d.disclaimers) ? d.disclaimers.slice() : [],
            parts,
            diagnosticFee: String(d.diagnosticFee || '').trim(),
            serviceCharge: String(d.serviceCharge || '').trim(),
            diagnosticFeePaid: normalizeTriCheckState(d.diagnosticFeePaid),
            itemChecked: normalizeTriCheckState(d.itemChecked),
            transferToServiceCenter: normalizeTriCheckState(d.transferToServiceCenter),
            price: String(d.price || '').trim(),
            priceCustom: Boolean(d.priceCustom),
            action: String(action || 'logged').trim().toLowerCase(),
            signedSlots,
            signatureCount: signedSlots.length,
            updatedAt: nowIso,
            createdAt: d.createdAt || nowIso,
        };
        if (replaceRecordKey && replaceRecordKey !== payload.recordKey) {
            payload.replaceRecordKey = replaceRecordKey;
        }
        return payload;
    }

    function upsertLocalRecords(normalizedItems) {
        const existing = loadLocalRecords();
        const map = new Map();
        existing.forEach((r) => {
            if (r && (r.recordKey || r.ticketId)) map.set(String(r.recordKey || r.ticketId), r);
        });
        normalizedItems.forEach((item) => {
            const key = String(item.recordKey || item.ticketId);
            const replaceKey = String(item.replaceRecordKey || '').trim();
            let replacedPrev = null;
            if (replaceKey && replaceKey !== key && map.has(replaceKey)) {
                replacedPrev = map.get(replaceKey);
                map.delete(replaceKey);
            }
            const prev = map.get(key) || replacedPrev;
            const prevAction = prev && prev.action ? String(prev.action).toLowerCase() : '';
            const nextAction = String(item.action || 'logged').toLowerCase();
            const keepPrevAction = Boolean(prevAction && !PASSIVE_RECORD_ACTIONS.has(prevAction) && PASSIVE_RECORD_ACTIONS.has(nextAction));
            const cleanItem = Object.assign({}, item);
            delete cleanItem.replaceRecordKey;
            map.set(key, prev
                ? Object.assign({}, prev, cleanItem, {
                    action: keepPrevAction ? prevAction : nextAction,
                    createdAt: prev.createdAt || cleanItem.createdAt,
                })
                : cleanItem);
        });
        const sorted = Array.from(map.values()).sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0));
        saveLocalRecords(sorted);
        return sorted;
    }

    async function logRecordsToBridge(itemsOrData, action, extra) {
        const rawList = Array.isArray(itemsOrData) ? itemsOrData : [itemsOrData];
        const items = rawList.filter(Boolean).map((d) => buildRecordPayloadFromData(d, action, extra));
        if (items.length === 0) return { ok: false, synced: false };
        upsertLocalRecords(items);
        try {
            const myName = getMyProfileName();
            const resp = await bridgeApiCall('POST', '/api/records', { action: action || 'logged', myName, items }, 4500);
            return Object.assign({ ok: true, synced: true }, resp || {});
        } catch (err) {
            return { ok: true, synced: false, error: String(err && err.message ? err.message : err) };
        }
    }

    function loadLocalStockPresets() {
        try {
            const raw = localStorage.getItem(STOCK_PRESETS_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function saveLocalStockPresets(list) {
        try {
            localStorage.setItem(STOCK_PRESETS_KEY, JSON.stringify((Array.isArray(list) ? list : []).slice(0, 60)));
        } catch (_) {}
    }

    // ============================================================ SECTION 2: Stock Build Queue, IDs & Parts Math Helpers
    function generateTicketId() {
        const timePart = Date.now().toString(36).toUpperCase().slice(-4);
        const randPart = Math.random().toString(36).substring(2, 5).toUpperCase();
        return 'WZ-' + timePart + randPart;
    }

    function generateStockBuildId() {
        const timePart = Date.now().toString(36).toUpperCase().slice(-4);
        const randPart = Math.random().toString(36).substring(2, 5).toUpperCase();
        return 'STK-' + timePart + randPart;
    }

    function parseMoneyNumber(val) {
        const cleaned = String(val || '').replace(/[^0-9.-]/g, '');
        if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return NaN;
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : NaN;
    }

    function formatMoneyAmount(num) {
        if (!Number.isFinite(num)) return '0.00';
        return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function parsePartQty(val) {
        const raw = String(val || '').trim();
        if (!raw) return 1;
        const n = parseFloat(raw.replace(/[^0-9.]/g, ''));
        return Number.isFinite(n) && n >= 0 ? n : 1;
    }

    function computePartActualCost(qtyVal, priceVal) {
        const p = parseMoneyNumber(priceVal);
        if (!Number.isFinite(p)) return NaN;
        return parsePartQty(qtyVal) * p;
    }

    function computePartExtended(qtyVal, priceVal) {
        return computePartActualCost(qtyVal, priceVal);
    }

    function computeBuildPartsTotals(parts) {
        let actualSum = 0;
        let extendedSum = 0;
        let hasAnyPrice = false;
        sanitizeBuildParts(parts).forEach((p) => {
            const actual = computePartActualCost(p.qty, p.price);
            if (Number.isFinite(actual)) {
                actualSum += actual;
                extendedSum += actual;
                hasAnyPrice = true;
            }
        });
        return { actualSum, extendedSum, hasAnyPrice };
    }

    function sanitizeBuildParts(parts) {
        if (!Array.isArray(parts)) return [];
        return parts.map((p) => {
            const part = String((p && p.part) || '');
            const serial = String((p && p.serial) || '');
            const qty = String((p && p.qty !== undefined ? p.qty : '') || '');
            const price = String((p && (p.price !== undefined ? p.price : (p.totalCost || p.unitCost))) || '');
            const extNum = computePartExtended(qty, price);
            const extended = Number.isFinite(extNum)
                ? extNum.toFixed(2)
                : String((p && p.extended) || '');
            return { part, serial, qty, price, extended };
        });
    }

    function hasNonEmptyBuildParts(parts) {
        return sanitizeBuildParts(parts).some((p) =>
            p.part.trim() || p.serial.trim() || p.qty.trim() || p.price.trim() || p.extended.trim()
        );
    }

    const EQUIPMENT_KINDS = [
        { kind: 'cpu', shortLabel: 'CPU', label: 'CPU / Model #' },
        { kind: 'laptop', shortLabel: 'Laptop', label: 'Laptop / Model #' },
        { kind: 'printer', shortLabel: 'Printer', label: 'Printer / Model #' },
        { kind: 'monitor', shortLabel: 'Monitor', label: 'Monitor / Model #' },
        { kind: 'other', shortLabel: 'Other', label: 'Other / Model #' },
    ];
    const EQUIPMENT_KIND_SET = new Set(EQUIPMENT_KINDS.map((k) => k.kind));

    function normalizeEquipmentKind(raw) {
        const s = String(raw || '').trim().toLowerCase();
        if (EQUIPMENT_KIND_SET.has(s)) return s;
        if (/printer|scanner/.test(s)) return 'printer';
        if (/monitor|display/.test(s)) return 'monitor';
        if (/laptop|notebook/.test(s)) return 'laptop';
        if (/cpu|desktop|tower|workstation|pc/.test(s)) return 'cpu';
        return 'other';
    }

    function createDefaultEquipmentItems() {
        return EQUIPMENT_KINDS.map((k) => ({
            kind: k.kind,
            checked: false,
            model: '',
            serial: '',
        }));
    }

    function sanitizeEquipmentItems(items) {
        if (!Array.isArray(items) || items.length === 0) {
            return createDefaultEquipmentItems();
        }
        return items.map((item) => {
            const kind = normalizeEquipmentKind(item && item.kind);
            const model = String((item && (item.model !== undefined ? item.model : item.device)) || '');
            const serial = String((item && item.serial) || '');
            const hasText = Boolean(model.trim() || serial.trim());
            const checked = Boolean(item && item.checked) || hasText;
            return { kind, checked, model, serial };
        });
    }

    function hasActiveEquipmentItems(items) {
        if (!Array.isArray(items) || items.length === 0) return false;
        return items.some((item) =>
            Boolean(item && (item.checked || String(item.model || '').trim() || String(item.serial || '').trim()))
        );
    }

    function summarizeEquipmentItems(items) {
        const clean = sanitizeEquipmentItems(items);
        const active = clean.filter((r) => r.checked || r.model.trim() || r.serial.trim());
        const models = active.map((r) => r.model.trim()).filter(Boolean);
        const serials = active.map((r) => r.serial.trim()).filter(Boolean);
        const kindLabels = active.map((r) => {
            const meta = EQUIPMENT_KINDS.find((k) => k.kind === r.kind);
            return meta ? meta.shortLabel : 'Other';
        });
        return {
            activeCount: active.length,
            primaryDevice: models[0] || '',
            primarySerial: serials[0] || '',
            deviceSummary: models.length > 0 ? models.join(', ') : kindLabels.join(', '),
            serialSummary: serials.join(', '),
            activeItems: active,
        };
    }

    function resolveEquipmentRowsFromData(data) {
        const d = data && typeof data === 'object' ? data : {};
        const accessoriesText = normalizeNotProvidedText(d.accessories || '');
        const deviceVal = normalizeNotProvidedText(d.device || '');
        const deviceWithAcc = accessoriesText
            ? (deviceVal || 'Device') + ' (' + accessoriesText + ')'
            : deviceVal;
        const serialText = normalizeNotProvidedText(d.serial || '');

        if (Array.isArray(d.equipmentItems) && hasActiveEquipmentItems(d.equipmentItems)) {
            const clean = sanitizeEquipmentItems(d.equipmentItems);
            let accApplied = false;
            return clean.map((item) => {
                const copy = Object.assign({}, item);
                if (!accApplied && accessoriesText && (copy.checked || copy.model.trim())) {
                    if (!copy.model.toLowerCase().includes(accessoriesText.toLowerCase())) {
                        copy.model = copy.model.trim()
                            ? (copy.model.trim() + ' (' + accessoriesText + ')')
                            : ('Device (' + accessoriesText + ')');
                    }
                    accApplied = true;
                }
                return copy;
            });
        }

        const eqKind = detectScanEquipmentKind(d);
        if (Array.isArray(d.equipmentItems) && !deviceWithAcc && !serialText) {
            return createDefaultEquipmentItems();
        }
        return EQUIPMENT_KINDS.map((k) => {
            const active = k.kind === eqKind;
            return {
                kind: k.kind,
                checked: active,
                model: active ? deviceWithAcc : '',
                serial: active ? serialText : '',
            };
        });
    }

    function createEmptyStockDraft(overrides) {
        const o = overrides || {};
        const buildParts = sanitizeBuildParts(
            o.buildParts && o.buildParts.length
                ? o.buildParts
                : [{ part: '', serial: '', qty: '', price: '', extended: '' }]
        );
        const totals = computeBuildPartsTotals(buildParts);
        const hasCustomFlag = o.priceCustom !== undefined;
        const priceCustom = hasCustomFlag
            ? Boolean(o.priceCustom)
            : Boolean(String(o.price || '').trim() && !totals.hasAnyPrice);
        const syncedPrice = totals.hasAnyPrice ? ('TT$ ' + totals.actualSum.toFixed(2)) : '';
        const price = priceCustom ? String(o.price || '') : (totals.hasAnyPrice ? syncedPrice : String(o.price || ''));
        const defaultBranch = syncAssignedStoreFromDom();
        return {
            queueId: String(o.queueId || ('sq-' + Math.random().toString(36).slice(2, 9))),
            ticketId: String(o.ticketId || generateStockBuildId()),
            branch: normalizeBranchName(String(o.branch || '')) || defaultBranch,
            techAssigned: String(o.techAssigned || 'Unassigned'),
            buildType: String(o.buildType || STOCK_BUILD_TYPE_OPTIONS[0]),
            device: String(o.device || ''),
            serial: String(o.serial || ''),
            price,
            priceCustom,
            description: String(o.description || ''),
            buildParts,
            createdAt: String(o.createdAt || new Date().toISOString()),
        };
    }

    function loadStockBuildQueue() {
        try {
            const raw = localStorage.getItem(BUILD_QUEUE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed.map((item) => createEmptyStockDraft(item));
        } catch (_) {
            return [];
        }
    }

    function saveStockBuildQueue(list) {
        try {
            const clean = Array.isArray(list) ? list.map((item) => createEmptyStockDraft(item)) : [];
            localStorage.setItem(BUILD_QUEUE_KEY, JSON.stringify(clean));
        } catch (_) {}
    }

    function loadStockDraft() {
        try {
            const raw = localStorage.getItem(BUILD_DRAFT_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') return createEmptyStockDraft(parsed);
        } catch (_) {}
        return null;
    }

    function saveStockDraft(draft) {
        try {
            if (!draft) localStorage.removeItem(BUILD_DRAFT_KEY);
            else localStorage.setItem(BUILD_DRAFT_KEY, JSON.stringify(createEmptyStockDraft(draft)));
        } catch (_) {}
    }

    function paginateStockTickets(list, perPage = STOCK_TICKETS_PER_PAGE) {
        const items = Array.isArray(list) ? list : [];
        if (!items.length) return [];
        const pages = [];
        for (let i = 0; i < items.length; i += perPage) {
            pages.push(items.slice(i, i + perPage));
        }
        return pages;
    }

    function isStockDraftMeaningful(draft) {
        if (!draft) return false;
        return Boolean(
            String(draft.device || '').trim() ||
            String(draft.serial || '').trim() ||
            String(draft.price || '').trim() ||
            String(draft.description || '').trim() ||
            hasNonEmptyBuildParts(draft.buildParts)
        );
    }

    function loadTicketDraftsMap() {
        try {
            const raw = localStorage.getItem(TICKET_DRAFTS_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_) {
            return {};
        }
    }

    function saveTicketDraftsMap(map) {
        try {
            const entries = Object.entries(map || {});
            if (entries.length > MAX_SAVED_TICKET_DRAFTS) {
                entries.sort((a, b) => Number((b[1] && b[1].updatedAt) || 0) - Number((a[1] && a[1].updatedAt) || 0));
                const trimmed = Object.fromEntries(entries.slice(0, MAX_SAVED_TICKET_DRAFTS));
                localStorage.setItem(TICKET_DRAFTS_KEY, JSON.stringify(trimmed));
            } else {
                localStorage.setItem(TICKET_DRAFTS_KEY, JSON.stringify(map || {}));
            }
        } catch (_) {}
    }

    function getTicketDraft(draftKey) {
        if (!draftKey) return null;
        const map = loadTicketDraftsMap();
        const entry = map[String(draftKey)];
        return entry && typeof entry === 'object' ? entry : null;
    }

    function saveTicketDraft(draftKey, draftPayload) {
        if (!draftKey || !draftPayload || typeof draftPayload !== 'object') return;
        const map = loadTicketDraftsMap();
        map[String(draftKey)] = Object.assign({}, draftPayload, { updatedAt: Date.now() });
        saveTicketDraftsMap(map);
    }

    function deleteTicketDraft(draftKey) {
        if (!draftKey) return;
        const map = loadTicketDraftsMap();
        if (Object.prototype.hasOwnProperty.call(map, String(draftKey))) {
            delete map[String(draftKey)];
            saveTicketDraftsMap(map);
        }
    }

    const BARCODE_SCANNER_FORMATS = [
        'code_128', 'code_39', 'code_93',
        'ean_13', 'ean_8', 'upc_a', 'upc_e',
        'itf', 'codabar', 'qr_code', 'data_matrix',
    ];

    function playBarcodeBeep() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1046.5, ctx.currentTime);
            gain.gain.setValueAtTime(0.08, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.095);
            setTimeout(() => { try { ctx.close(); } catch (_) {} }, 160);
        } catch (_) {}
    }

    // Code 128 Auto (Code B / Code C) pure-JS generator (patterns 0..105 = 11 modules, 106 = 13-module Stop)
    const CODE128_PATTERNS = [
        '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
        '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
        '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
        '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
        '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
        '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
        '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
        '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
        '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
        '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
        '114131','311141','411131','211412','211214','211232','2331112',
    ];

    function sanitizeCode128Text(rawText) {
        return String(rawText || '').replace(/[^\x20-\x7E]/g, '').trim();
    }

    function encodeCode128(rawText) {
        const text = sanitizeCode128Text(rawText);
        if (!text) return null;

        const digitRunAt = (idx) => {
            let len = 0;
            while (idx + len < text.length && text[idx + len] >= '0' && text[idx + len] <= '9') len += 1;
            return len;
        };

        const values = [];
        let idx = 0;
        let inCodeC = digitRunAt(0) >= 4 || (digitRunAt(0) === 2 && text.length === 2);
        const startCode = inCodeC ? 105 : 104;

        while (idx < text.length) {
            if (inCodeC) {
                const run = digitRunAt(idx);
                if (run >= 2) {
                    values.push(Number(text.slice(idx, idx + 2)));
                    idx += 2;
                } else {
                    values.push(100); // Switch to Code B
                    inCodeC = false;
                }
            } else {
                const run = digitRunAt(idx);
                if (run >= 4 && (run % 2 === 0 || idx + run < text.length ? run >= 4 : run >= 5)) {
                    values.push(99); // Switch to Code C
                    inCodeC = true;
                } else {
                    values.push(text.charCodeAt(idx) - 32);
                    idx += 1;
                }
            }
        }

        let checksum = startCode;
        for (let i = 0; i < values.length; i++) {
            checksum += values[i] * (i + 1);
        }
        const checkDigit = checksum % 103;
        const allSymbols = [startCode, ...values, checkDigit, 106];

        const bars = [];
        let x = 0;
        allSymbols.forEach((sym) => {
            const pat = CODE128_PATTERNS[sym] || CODE128_PATTERNS[0];
            for (let j = 0; j < pat.length; j++) {
                const w = Number(pat[j]);
                if (j % 2 === 0) {
                    bars.push({ x, w });
                }
                x += w;
            }
        });

        return { text, bars, totalModules: x };
    }

    function buildCode128Svg(rawText, opts = {}) {
        const enc = encodeCode128(rawText);
        if (!enc) return '';
        const quiet = Number.isFinite(opts.quietModules) ? opts.quietModules : 10;
        const barH = Number.isFinite(opts.barHeight) ? opts.barHeight : 32;
        const padTop = Number.isFinite(opts.padTop) ? opts.padTop : 2;
        const padBottom = Number.isFinite(opts.padBottom) ? opts.padBottom : 2;
        const showText = Boolean(opts.showText);
        const fontSize = Number.isFinite(opts.fontSize) ? opts.fontSize : 9.5;
        const textAreaH = showText ? (fontSize + 4) : 0;

        const vbW = enc.totalModules + quiet * 2;
        const vbH = padTop + barH + textAreaH + padBottom;
        const pathData = enc.bars.map((b) => 'M' + (b.x + quiet) + ',' + padTop + 'h' + b.w + 'v' + barH + 'h-' + b.w + 'z').join('');
        const clsAttr = opts.className ? ' class="' + escapeHtml(opts.className) + '"' : '';
        const textEl = showText
            ? '<text x="' + (vbW / 2).toFixed(1) + '" y="' + (padTop + barH + fontSize + 1) + '" text-anchor="middle" fill="#000000" font-family="Courier New, monospace" font-size="' + fontSize + '" font-weight="700" letter-spacing="0.4">' + escapeHtml(enc.text) + '</text>'
            : '';

        return '<svg xmlns="http://www.w3.org/2000/svg"' + clsAttr +
            ' viewBox="0 0 ' + vbW + ' ' + vbH + '"' +
            ' preserveAspectRatio="xMidYMid meet" role="img" aria-label="Barcode ' + escapeHtml(enc.text) + '">' +
            '<rect width="' + vbW + '" height="' + vbH + '" fill="#ffffff"/>' +
            '<path d="' + pathData + '" fill="#000000" shape-rendering="crispEdges"/>' +
            textEl +
            '</svg>';
    }

    function renderCode128PngBlob(rawText, opts = {}) {
        const enc = encodeCode128(rawText);
        if (!enc) return Promise.reject(new Error('Enter a valid serial number first'));
        const modPx = Math.max(2, Number(opts.modulePx) || 3);
        const quietPx = modPx * 10;
        const barH = Number(opts.barHeightPx) || 96;
        const label = String(opts.label || '').trim();
        const topPad = label ? 32 : 16;
        const bottomPad = 42;
        const width = Math.max(280, enc.totalModules * modPx + quietPx * 2);
        const height = topPad + barH + bottomPad;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        const barsTotalW = enc.totalModules * modPx;
        const startX = Math.round((width - barsTotalW) / 2);
        if (label) {
            ctx.fillStyle = '#52525b';
            ctx.font = 'bold 13px Arial, Helvetica, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(label.toUpperCase(), width / 2, 20);
        }

        ctx.fillStyle = '#000000';
        enc.bars.forEach((b) => {
            ctx.fillRect(startX + b.x * modPx, topPad, b.w * modPx, barH);
        });

        ctx.fillStyle = '#000000';
        ctx.font = 'bold 18px "Courier New", Courier, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(enc.text, width / 2, topPad + barH + 24);

        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Barcode PNG export failed'))), 'image/png');
        });
    }

    let activeStockBarcodeModal = null;
    function closeActiveStockBarcodeModal() {
        if (activeStockBarcodeModal && typeof activeStockBarcodeModal.close === 'function') {
            try { activeStockBarcodeModal.close(); } catch (_) {}
        }
        activeStockBarcodeModal = null;
    }

    // ============================================================ SECTION 3: DOM Sync Engine, Caching & Telemetry
    let syncEngineMode = (() => {
        try {
            const saved = localStorage.getItem(SYNC_MODE_KEY);
            return saved === 'legacy' ? 'legacy' : 'optimized';
        } catch {
            return 'optimized';
        }
    })();

    const perfMetrics = {
        mode: syncEngineMode,
        ticks: 0,
        nodesVisited: 0,
        lastTickNodes: 0,
        lastTickMs: 0,
        totalMs: 0,
        avgTickMs: 0,
        cacheHits: 0,
        cacheMisses: 0,
        mutationsHandled: 0,
        startedAt: performance.now(),
    };

    let perfDiagnosticsOpen = false;
    function shouldEmitPerfEvent() {
        return Boolean(perfDiagnosticsOpen || window.__WIZZ_PERF_DEBUG__);
    }

    function resetPerfMetrics(modeOverride) {
        if (modeOverride) syncEngineMode = modeOverride;
        perfMetrics.mode = syncEngineMode;
        perfMetrics.ticks = 0;
        perfMetrics.nodesVisited = 0;
        perfMetrics.lastTickNodes = 0;
        perfMetrics.lastTickMs = 0;
        perfMetrics.totalMs = 0;
        perfMetrics.avgTickMs = 0;
        perfMetrics.cacheHits = 0;
        perfMetrics.cacheMisses = 0;
        perfMetrics.mutationsHandled = 0;
        perfMetrics.startedAt = performance.now();
        window.__WIZZ_DOM_PERF__ = perfMetrics;
        if (shouldEmitPerfEvent()) {
            window.dispatchEvent(new CustomEvent('wizz:dom-perf', { detail: Object.assign({}, perfMetrics) }));
        }
    }

    function recordPerfTick(startMs, nodesCount) {
        const elapsed = Math.max(0.001, performance.now() - startMs);
        perfMetrics.mode = syncEngineMode;
        perfMetrics.ticks += 1;
        perfMetrics.lastTickNodes = nodesCount;
        perfMetrics.nodesVisited += nodesCount;
        perfMetrics.lastTickMs = elapsed;
        perfMetrics.totalMs += elapsed;
        perfMetrics.avgTickMs = perfMetrics.totalMs / perfMetrics.ticks;
        window.__WIZZ_DOM_PERF__ = perfMetrics;
        if (shouldEmitPerfEvent()) {
            window.dispatchEvent(new CustomEvent('wizz:dom-perf', { detail: Object.assign({}, perfMetrics) }));
        }
    }

    // Cached DOM reference pool for optimized mode
    const domCache = {
        dialog: null,
        profileEl: null,
        avatarImgEl: null,
        titleEl: null,
        priceEl: null,
        chargeFormEl: null,
        contactNameEl: null,
        contactPhoneEl: null,
        contactEmailEl: null,
        messageBubbleEl: null,
        selects: Object.create(null),
        deviceGridEl: null,
        shadowHosts: [],
        shadowDialog: null,
    };

    function clearDomCache() {
        domCache.dialog = null;
        domCache.profileEl = null;
        domCache.avatarImgEl = null;
        domCache.titleEl = null;
        domCache.priceEl = null;
        domCache.chargeFormEl = null;
        domCache.contactNameEl = null;
        domCache.contactPhoneEl = null;
        domCache.contactEmailEl = null;
        domCache.messageBubbleEl = null;
        domCache.selects = Object.create(null);
        domCache.deviceGridEl = null;
        domCache.shadowHosts = [];
        domCache.shadowDialog = null;
    }

    function countVisited(val) {
        perfMetrics._tickNodes = (perfMetrics._tickNodes || 0) + val;
    }

    // Legacy wildcard walker (only used in 'legacy' mode to benchmark overhead)
    function legacyFindAllTargets(root, selector, results = []) {
        if (!root || typeof root.querySelectorAll !== 'function') return results;
        const matches = root.querySelectorAll(selector);
        countVisited(matches.length);
        matches.forEach((el) => results.push(el));

        const allElements = root.querySelectorAll('*');
        countVisited(allElements.length);
        for (const node of allElements) {
            if (node.shadowRoot) {
                legacyFindAllTargets(node.shadowRoot, selector, results);
            }
        }
        return results;
    }

    function optimizedQueryAll(root, selector) {
        if (!root || typeof root.querySelectorAll !== 'function') return [];
        const list = Array.from(root.querySelectorAll(selector));
        countVisited(list.length + 1);
        if (domCache.shadowHosts.length) {
            for (const host of domCache.shadowHosts) {
                if (host && host.isConnected && host.shadowRoot) {
                    const sub = host.shadowRoot.querySelectorAll(selector);
                    countVisited(sub.length + 1);
                    sub.forEach((el) => list.push(el));
                }
            }
        }
        return list;
    }

    function refreshShadowHostCache(dialog) {
        const hosts = [];
        const scope = dialog || document.body;
        if (!scope) return;
        // Only inspect custom elements (tag names containing '-') instead of '*'
        const candidates = scope.querySelectorAll('*');
        // Note: only called once per dialog open/swap
        countVisited(candidates.length);
        for (const node of candidates) {
            if (node.shadowRoot && !node.id?.startsWith('tm-')) hosts.push(node);
        }
        domCache.shadowHosts = hosts;
        domCache.shadowDialog = dialog || null;
    }

    function findAllTargets(root, selector) {
        if (syncEngineMode === 'legacy') {
            return legacyFindAllTargets(root, selector, []);
        }
        return optimizedQueryAll(root, selector);
    }

    function getTicketDialog() {
        if (syncEngineMode === 'optimized') {
            if (domCache.dialog && domCache.dialog.isConnected) {
                perfMetrics.cacheHits += 1;
                countVisited(1);
                return domCache.dialog;
            }
            perfMetrics.cacheMisses += 1;
            const byId = document.getElementById('ticket-dialog');
            countVisited(1);
            if (byId) {
                domCache.dialog = byId;
                return byId;
            }
            const fallback = document.querySelector('dialog#ticket-dialog, dialog.ticket-dialog');
            countVisited(1);
            domCache.dialog = fallback || null;
            return domCache.dialog;
        }
        const byId = document.getElementById('ticket-dialog');
        countVisited(1);
        return byId || legacyFindAllTargets(document, 'dialog#ticket-dialog, dialog.ticket-dialog')[0] || null;
    }

    function findInDialog(dialog, selector) {
        if (dialog) {
            if (syncEngineMode === 'optimized') {
                if (domCache.shadowDialog !== dialog && domCache.shadowHosts.length === 0) {
                    // Shadow host scan deferred & cached once per dialog lifecycle
                    domCache.shadowDialog = dialog;
                }
                const inside = optimizedQueryAll(dialog, selector);
                if (inside.length) return inside;
            } else {
                const inside = legacyFindAllTargets(dialog, selector);
                if (inside.length) return inside;
            }
        }
        return findAllTargets(document, selector);
    }

    function queryCachedFirst(dialog, cacheKey, selector) {
        if (syncEngineMode === 'optimized') {
            const cached = domCache[cacheKey];
            if (cached && cached.isConnected && (!dialog || dialog.contains(cached))) {
                perfMetrics.cacheHits += 1;
                countVisited(1);
                return cached;
            }
            perfMetrics.cacheMisses += 1;
            const found = (dialog ? dialog.querySelector(selector) : null) || document.querySelector(selector);
            countVisited(2);
            domCache[cacheKey] = found || null;
            return found || null;
        }
        return findInDialog(dialog, selector)[0] || null;
    }

    function isDialogOpenFast(dialog) {
        return Boolean(dialog && dialog.isConnected && (dialog.open || dialog.hasAttribute('open')));
    }

    function isVisibleTarget(el) {
        if (!el || !el.isConnected) return false;
        if (el.tagName === 'DIALOG' && !el.open && !el.hasAttribute('open')) return false;
        const dialog = el.closest && el.closest('dialog');
        if (dialog && !dialog.open && !dialog.hasAttribute('open')) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        return el.getClientRects().length > 0;
    }

    function normalizePersonName(val) {
        return String(val || '').replace(/\s+/g, ' ').trim().toLowerCase();
    }

    function getFirstName(val) {
        const clean = String(val || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '';
        return clean.split(' ')[0] || '';
    }

    function isQolAvatarNode(node) {
        if (!node) return false;
        const el = node.nodeType === 1 ? node : node.parentElement;
        if (!el) return false;
        if (el.classList && (
            el.classList.contains('qol-avatar') ||
            el.classList.contains('qol-profile-image') ||
            el.classList.contains('qol-icon') ||
            el.classList.contains('qol-action')
        )) return true;
        if (el.hasAttribute && (el.hasAttribute('data-qol-avatar-support') || el.hasAttribute('data-qol-photo-loaded') || el.hasAttribute('data-qol-icon'))) return true;
        const tag = el.tagName;
        if (tag === 'svg' || tag === 'SVG' || tag === 'path' || tag === 'PATH') return true;
        return Boolean(el.closest && el.closest('.qol-avatar, [data-qol-avatar-support], [data-qol-icon]'));
    }

    function readTechName() {
        if (syncEngineMode === 'optimized') {
            const el = queryCachedFirst(null, 'profileEl', '.profile-name');
            if (!el || isQolAvatarNode(el)) return '';
            return (el.textContent || el.innerText || '').trim();
        }
        const profileEls = findAllTargets(document, '.profile-name');
        for (const profileEl of profileEls) {
            if (isQolAvatarNode(profileEl)) continue;
            if (isVisibleTarget(profileEl)) {
                const visibleName = (profileEl.textContent || profileEl.innerText || '').trim();
                if (visibleName) return visibleName;
            }
        }
        for (const profileEl of profileEls) {
            if (isQolAvatarNode(profileEl)) continue;
            const name = (profileEl.textContent || profileEl.innerText || '').trim();
            if (name) return name;
        }
        return '';
    }

    function readTechAvatarUrl() {
        const avatarSel = '.profile .qol-profile-image, .qol-avatar[data-qol-avatar-support] img.qol-profile-image, [data-qol-avatar-support] img';
        const img = syncEngineMode === 'optimized'
            ? queryCachedFirst(null, 'avatarImgEl', avatarSel)
            : document.querySelector(avatarSel);
        if (!img) return '';
        const src = String(img.currentSrc || img.getAttribute('src') || '').trim();
        if (!src || (img.complete && img.naturalWidth === 0)) return '';
        return src;
    }

    function readSelectText(dialog, propName, strictDialogOnly = false) {
        const selector = '.ticket-properties select[data-property="' + propName + '"], select[data-property="' + propName + '"]';
        let sel = null;
        if (syncEngineMode === 'optimized') {
            const cached = domCache.selects[propName];
            if (cached && cached.isConnected && (!dialog || dialog.contains(cached))) {
                perfMetrics.cacheHits += 1;
                countVisited(1);
                sel = cached;
            } else {
                perfMetrics.cacheMisses += 1;
                sel = dialog ? dialog.querySelector(selector) : (!strictDialogOnly ? document.querySelector(selector) : null);
                countVisited(1);
                if (sel) domCache.selects[propName] = sel;
            }
        } else {
            const matches = strictDialogOnly
                ? (dialog ? findAllTargets(dialog, selector) : [])
                : findInDialog(dialog, selector);
            sel = matches[0];
        }
        if (!sel) return '';
        if (sel.tagName === 'SELECT') {
            const opt = (sel.selectedOptions && sel.selectedOptions[0]) ||
                (sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null) ||
                sel.querySelector('option[selected]');
            if (opt) return (opt.textContent || opt.text || '').trim();
            if (sel.value) {
                const byVal = Array.from(sel.options || []).find((o) => o.value === sel.value);
                if (byVal) return (byVal.textContent || byVal.text || '').trim();
            }
            return '';
        }
        return (sel.value || sel.textContent || '').trim();
    }

    function getAssigneeMismatchInfo(dialog) {
        if (!dialog) return { mismatch: false, profileName: '', profileFirstName: '', assigneeName: '' };
        const profileNameRaw = readTechName();
        const assigneeRaw = readSelectText(dialog, 'assigneeId', true);
        const profileName = normalizePersonName(profileNameRaw);
        const assigneeName = normalizePersonName(assigneeRaw);
        const profileFirstName = getFirstName(profileNameRaw);
        if (!profileName || !assigneeName) {
            return { mismatch: false, profileName: profileNameRaw, profileFirstName, assigneeName: assigneeRaw };
        }
        return {
            mismatch: assigneeName === 'unassigned' || profileName !== assigneeName,
            profileName: profileNameRaw,
            profileFirstName,
            assigneeName: assigneeRaw,
        };
    }

    function readDeviceRecord(dialog) {
        const record = {
            branch: '',
            requestType: '',
            device: '',
            serial: '',
            invoice: '',
            accessories: '',
            warranty: false,
        };
        let gridEl = null;
        let rows = [];
        if (syncEngineMode === 'optimized') {
            gridEl = queryCachedFirst(dialog, 'deviceGridEl', '.device-record-grid');
            if (gridEl) {
                rows = Array.from(gridEl.children);
                countVisited(rows.length);
            }
        } else {
            rows = findInDialog(dialog, '.device-record-grid > div');
        }
        rows.forEach((row) => {
            const labelEl = row.querySelector('span');
            const valueEl = row.querySelector('strong');
            if (!labelEl || !valueEl) return;
            const label = (labelEl.textContent || '').trim().toLowerCase();
            const rawVal = (valueEl.textContent || '').trim();
            const isNotProvided = /^not\s+provided$/i.test(rawVal);
            const val = isNotProvided ? 'N/A' : rawVal;
            if (label.includes('branch')) record.branch = isNotProvided ? '' : rawVal;
            else if (label.includes('request')) record.requestType = isNotProvided ? '' : rawVal;
            else if (label.includes('device') || label.includes('model')) record.device = val;
            else if (label.includes('serial')) record.serial = val;
            else if (label.includes('invoice')) record.invoice = val;
            else if (label.includes('accessor') || label.includes('charger')) record.accessories = val;
            else if (label.includes('warranty')) {
                const lower = rawVal.toLowerCase();
                record.warranty = lower === 'yes' || lower === 'true' || lower === 'in warranty';
            }
        });
        return record;
    }

    function extractEmailAddress(raw) {
        const text = String(raw || '').trim();
        if (!text) return '';
        const cleaned = text.replace(/^mailto:/i, '').split('?')[0].trim();
        const m = cleaned.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
        return m ? m[0].trim() : '';
    }

    function readContactInfo(dialog) {
        const nameEl = queryCachedFirst(dialog, 'contactNameEl', '.ticket-contact-strip .ticket-contact-name, .ticket-contact-name, .requester-field .requester strong');
        const phoneEl = queryCachedFirst(dialog, 'contactPhoneEl', '.ticket-contact-strip .ticket-contact-phone, .ticket-contact-phone');
        const emailEl = queryCachedFirst(
            dialog,
            'contactEmailEl',
            '.ticket-contact-strip .ticket-contact-email, .ticket-contact-email, .requester-field .requester small, .requester-field small, .ticket-contact-strip small, .ticket-contact small, .requester small'
        );

        let email = '';
        if (emailEl) {
            email = extractEmailAddress(emailEl.getAttribute && emailEl.getAttribute('href') ? emailEl.getAttribute('href') : (emailEl.textContent || ''));
            if (!email) {
                email = extractEmailAddress(emailEl.textContent || '');
            }
        }
        if (!email && dialog && typeof dialog.querySelectorAll === 'function') {
            const smallNodes = dialog.querySelectorAll('small, a[href^="mailto:"]');
            countVisited(smallNodes.length);
            for (const node of smallNodes) {
                const candidate = node.tagName === 'A'
                    ? (node.getAttribute('href') || node.textContent || '')
                    : (node.textContent || '');
                const parsed = extractEmailAddress(candidate);
                if (parsed) {
                    domCache.contactEmailEl = node;
                    email = parsed;
                    break;
                }
            }
        }

        return {
            customer: nameEl ? normalizeNotProvidedText(nameEl.textContent || '') : '',
            phone: phoneEl ? normalizeNotProvidedText(phoneEl.textContent || '') : '',
            email,
        };
    }

    function readTicketId(dialog) {
        if (dialog && typeof dialog.getAttribute === 'function') {
            const attrId = dialog.getAttribute('data-ticket-id') || dialog.getAttribute('data-id');
            if (attrId && attrId.trim()) return attrId.trim().replace(/^#/, '');
        }
        const eyebrowEls = syncEngineMode === 'optimized'
            ? (dialog ? Array.from(dialog.querySelectorAll('.eyebrow, .ticket-number, [data-ticket-id]')) : [])
            : findInDialog(dialog, '.eyebrow, .ticket-number, [data-ticket-id]');
        countVisited(eyebrowEls.length);
        for (const el of eyebrowEls) {
            const dataAttr = el.getAttribute && el.getAttribute('data-ticket-id');
            if (dataAttr && dataAttr.trim()) return dataAttr.trim().replace(/^#/, '');
            const raw = (el.textContent || '').trim();
            if (!raw) continue;
            const hashMatch = raw.match(/#\s*([A-Z0-9][A-Z0-9-]*)/i);
            if (hashMatch && hashMatch[1]) return hashMatch[1].trim();
            const wzMatch = raw.match(/\b(WZ-[A-Z0-9-]+)\b/i);
            if (wzMatch && wzMatch[1]) return wzMatch[1].trim();
        }
        const titleEl = queryCachedFirst(dialog, 'titleEl', '#ticket-dialog-title');
        if (titleEl) {
            const tRaw = (titleEl.textContent || '').trim();
            const tMatch = tRaw.match(/#\s*([A-Z0-9][A-Z0-9-]*)/i) || tRaw.match(/\b(WZ-[A-Z0-9-]+)\b/i);
            if (tMatch && tMatch[1]) return tMatch[1].trim();
        }
        const urlMatch = String(window.location.pathname + window.location.search).match(/\/tickets\/([A-Z0-9][A-Z0-9-]*)/i);
        if (urlMatch && urlMatch[1]) return urlMatch[1].trim();
        return '';
    }

    function readDialogSubject(dialog) {
        const titleEl = queryCachedFirst(dialog, 'titleEl', '#ticket-dialog-title');
        return titleEl ? (titleEl.textContent || '').trim() : '';
    }

    function hasChargeMoneyValue(val) {
        const txt = String(val || '').trim();
        if (!txt) return false;
        return /\d/.test(txt) && Number.isFinite(parseMoneyNumber(txt));
    }

    function getChargeTotalInfo(dialog) {
        const priceEl = queryCachedFirst(dialog, 'priceEl', '.charge-summary-total') ||
            document.querySelector('dialog[open] .charge-summary-total');
        const rawText = priceEl ? (priceEl.textContent || '').trim() : '';
        const summaryEl = priceEl && typeof priceEl.closest === 'function' ? priceEl.closest('summary') : null;
        const detailsEl = summaryEl && typeof summaryEl.closest === 'function'
            ? summaryEl.closest('details')
            : (priceEl && typeof priceEl.closest === 'function' ? priceEl.closest('details') : null);
        return {
            found: Boolean(priceEl),
            rawText,
            hasMoney: hasChargeMoneyValue(rawText),
            priceEl: priceEl || null,
            summaryEl: summaryEl || null,
            detailsEl: detailsEl || null,
        };
    }

    function readChargeForm(dialog) {
        let form = null;
        if (syncEngineMode === 'optimized') {
            const cached = domCache.chargeFormEl;
            if (cached && cached.isConnected && (!dialog || dialog.contains(cached))) {
                perfMetrics.cacheHits += 1;
                countVisited(1);
                form = cached;
            } else {
                perfMetrics.cacheMisses += 1;
                form = (dialog ? dialog.querySelector('form[data-charge-form], form.charge-form') : null) ||
                    document.querySelector('dialog[open] form[data-charge-form], dialog[open] form.charge-form');
                countVisited(2);
                domCache.chargeFormEl = form || null;
            }
        } else {
            form = findInDialog(dialog, 'form[data-charge-form], form.charge-form')[0] || null;
        }

        const empty = {
            found: false,
            hasData: false,
            hasMoney: false,
            parts: [],
            diagnosticFee: '',
            serviceCharge: '',
            partsTotal: '',
            ticketTotal: '',
            ticketTotalFormatted: '',
            chargeNote: '',
        };
        if (!form) return empty;

        const rowEls = Array.from(form.querySelectorAll('.charge-parts .charge-row, [data-charge-row]'));
        countVisited(rowEls.length + 1);
        const parts = [];
        let computedPartsSum = 0;

        rowEls.forEach((row) => {
            const descEl = row.querySelector('input[name="partDescription"]');
            const serEl = row.querySelector('input[name="partSerial"]');
            const qtyEl = row.querySelector('input[name="partQuantity"]');
            const costEl = row.querySelector('input[name="partUnitCost"]');
            const lineEl = row.querySelector('[data-line-total]');

            const part = descEl ? String(descEl.value || '').trim() : '';
            const serial = serEl ? String(serEl.value || '').trim() : '';
            const qty = qtyEl ? String(qtyEl.value || '').trim() : '';
            const price = costEl ? String(costEl.value || '').trim() : '';
            const lineRaw = lineEl ? String(lineEl.textContent || '').trim() : '';
            const extNum = computePartExtended(qty || '1', price);
            const lineNum = Number.isFinite(extNum) ? extNum : parseMoneyNumber(lineRaw);

            if (!part && !serial && !price && !Number.isFinite(lineNum)) return;
            if (Number.isFinite(lineNum)) computedPartsSum += lineNum;

            parts.push({
                part,
                serial,
                qty: qty || '1',
                price,
                extended: Number.isFinite(lineNum) ? lineNum.toFixed(2) : '',
            });
        });

        const diagInput = form.querySelector('input[name="diagnosticFee"]');
        const svcInput = form.querySelector('input[name="serviceCharge"]');
        const noteInput = form.querySelector('textarea[name="note"], input[name="note"]');
        const partsTotalEl = form.querySelector('[data-charge-total="parts"]');
        const diagTotalEl = form.querySelector('[data-charge-total="diagnostic"]');
        const svcTotalEl = form.querySelector('[data-charge-total="service"]');
        const grandTotalEl = form.querySelector('[data-charge-total="total"]');
        countVisited(7);

        const diagRaw = diagInput ? String(diagInput.value || '').trim() : (diagTotalEl ? String(diagTotalEl.textContent || '').trim() : '');
        const svcRaw = svcInput ? String(svcInput.value || '').trim() : (svcTotalEl ? String(svcTotalEl.textContent || '').trim() : '');
        const diagNum = parseMoneyNumber(diagRaw);
        const svcNum = parseMoneyNumber(svcRaw);
        const chargeNote = noteInput ? String(noteInput.value || '').trim() : '';

        const partsTotalRaw = partsTotalEl ? String(partsTotalEl.textContent || '').trim() : '';
        const partsTotalParsed = parseMoneyNumber(partsTotalRaw);
        const partsTotalNum = Number.isFinite(partsTotalParsed) ? partsTotalParsed : computedPartsSum;

        const grandTotalRaw = grandTotalEl ? String(grandTotalEl.textContent || '').trim() : '';
        const grandTotalParsed = parseMoneyNumber(grandTotalRaw);
        const computedGrand = partsTotalNum + (Number.isFinite(diagNum) ? diagNum : 0) + (Number.isFinite(svcNum) ? svcNum : 0);
        const grandTotalNum = Number.isFinite(grandTotalParsed) ? grandTotalParsed : computedGrand;

        const hasMoneyParts = parts.some((p) => {
            const n = parseMoneyNumber(p.price);
            return Number.isFinite(n) && n > 0;
        });
        const hasMoneyFees = (Number.isFinite(diagNum) && diagNum > 0) || (Number.isFinite(svcNum) && svcNum > 0);
        const hasData = parts.length > 0 || hasMoneyFees || Boolean(chargeNote);
        const hasMoney = hasMoneyParts || hasMoneyFees || (Number.isFinite(grandTotalNum) && grandTotalNum > 0);

        return {
            found: true,
            hasData,
            hasMoney,
            parts,
            diagnosticFee: Number.isFinite(diagNum) ? diagNum.toFixed(2) : '',
            serviceCharge: Number.isFinite(svcNum) ? svcNum.toFixed(2) : '',
            partsTotal: Number.isFinite(partsTotalNum) ? partsTotalNum.toFixed(2) : '',
            ticketTotal: Number.isFinite(grandTotalNum) ? grandTotalNum.toFixed(2) : '',
            ticketTotalFormatted: Number.isFinite(grandTotalNum) ? ('TT$ ' + formatMoneyAmount(grandTotalNum)) : '',
            chargeNote,
        };
    }

    function readChargeTotal(dialog, chargeForm) {
        const info = getChargeTotalInfo(dialog);
        if (info.hasMoney) return info.rawText;
        if (chargeForm && chargeForm.hasMoney && chargeForm.ticketTotalFormatted) {
            return chargeForm.ticketTotalFormatted;
        }
        return '';
    }

    function readDialogDescription(dialog) {
        if (syncEngineMode === 'optimized') {
            const cachedBubble = queryCachedFirst(dialog, 'messageBubbleEl', '.message-bubble, [data-property="description"], .ticket-description, .ticket-issue-description');
            if (cachedBubble) {
                const val = (cachedBubble.tagName === 'TEXTAREA' || cachedBubble.tagName === 'INPUT')
                    ? (cachedBubble.value || '').trim()
                    : (cachedBubble.textContent || '').trim();
                if (val) return val;
            }
            return '';
        }
        const bubbles = findInDialog(dialog, '.message-bubble');
        for (const bubble of bubbles) {
            const val = (bubble.textContent || '').trim();
            if (val) return val;
        }
        const candidates = findInDialog(
            dialog,
            '[data-property="description"], .ticket-description, .ticket-issue-description, .ticket-body-text, .ticket-summary-body'
        );
        for (const el of candidates) {
            const val = (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')
                ? (el.value || '').trim()
                : (el.textContent || '').trim();
            if (val) return val;
        }
        return '';
    }

    function readLiveCrmSnapshot() {
        const t0 = performance.now();
        perfMetrics._tickNodes = 0;

        const dialog = getTicketDialog();
        const contact = readContactInfo(dialog);
        const deviceRecord = readDeviceRecord(dialog);
        const branchProp = readSelectText(dialog, 'branchId');
        const assigneeProp = readSelectText(dialog, 'assigneeId');
        const chargeForm = readChargeForm(dialog);

        const snap = {
            customer: contact.customer,
            phone: contact.phone,
            email: contact.email,
            price: readChargeTotal(dialog, chargeForm),
            techAssigned: assigneeProp || readTechName(),
            branch: normalizeBranchName(branchProp || deviceRecord.branch),
            requestType: deviceRecord.requestType,
            subject: readDialogSubject(dialog),
            category: readSelectText(dialog, 'category'),
            priority: readSelectText(dialog, 'priority'),
            device: deviceRecord.device,
            serial: deviceRecord.serial,
            invoice: deviceRecord.invoice,
            accessories: deviceRecord.accessories,
            warranty: Boolean(deviceRecord.warranty),
            description: readDialogDescription(dialog),
            chargeParts: chargeForm.parts,
            diagnosticFee: chargeForm.hasData ? chargeForm.diagnosticFee : '',
            serviceCharge: chargeForm.hasData ? chargeForm.serviceCharge : '',
            partsTotal: chargeForm.hasData ? chargeForm.partsTotal : '',
            ticketTotal: chargeForm.hasData ? chargeForm.ticketTotal : '',
            chargeNote: chargeForm.hasData ? chargeForm.chargeNote : '',
            hasCrmChargeForm: Boolean(chargeForm.hasData),
        };

        recordPerfTick(t0, perfMetrics._tickNodes || 0);
        return snap;
    }

    // ============================================================ SECTION 4: Live Theme Sync
    function hslToRgbValues(h, s, l) {
        s /= 100;
        l /= 100;
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const hp = (((h % 360) + 360) % 360) / 60;
        const x = c * (1 - Math.abs((hp % 2) - 1));
        let rgb;
        if (hp < 1) rgb = [c, x, 0];
        else if (hp < 2) rgb = [x, c, 0];
        else if (hp < 3) rgb = [0, c, x];
        else if (hp < 4) rgb = [0, x, c];
        else if (hp < 5) rgb = [x, 0, c];
        else rgb = [c, 0, x];
        const m = l - c / 2;
        return {
            r: Math.round((rgb[0] + m) * 255),
            g: Math.round((rgb[1] + m) * 255),
            b: Math.round((rgb[2] + m) * 255),
        };
    }

    function parseCssColor(str) {
        if (!str) return null;
        const s = String(str).trim().toLowerCase();
        const hexMatch = s.match(/^#([0-9a-f]{3,8})$/);
        if (hexMatch) {
            let hex = hexMatch[1];
            if (hex.length === 3 || hex.length === 4) {
                hex = hex.split('').map((ch) => ch + ch).join('');
            }
            return {
                r: parseInt(hex.slice(0, 2), 16),
                g: parseInt(hex.slice(2, 4), 16),
                b: parseInt(hex.slice(4, 6), 16),
            };
        }
        const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/);
        if (rgbMatch) {
            return {
                r: Math.min(255, Math.max(0, Math.round(Number(rgbMatch[1])))),
                g: Math.min(255, Math.max(0, Math.round(Number(rgbMatch[2])))),
                b: Math.min(255, Math.max(0, Math.round(Number(rgbMatch[3])))),
            };
        }
        const hslMatch = s.match(/^hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%/);
        if (hslMatch) {
            return hslToRgbValues(Number(hslMatch[1]), Number(hslMatch[2]), Number(hslMatch[3]));
        }
        return null;
    }

    function relativeLuminance(rgb) {
        if (!rgb) return 0;
        const chan = (v) => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * chan(rgb.r) + 0.7152 * chan(rgb.g) + 0.0722 * chan(rgb.b);
    }

    function readCssVar(rootStyle, computedStyle, name) {
        const inlineVal = rootStyle ? rootStyle.getPropertyValue(name).trim() : '';
        if (inlineVal) return inlineVal;
        return computedStyle ? computedStyle.getPropertyValue(name).trim() : '';
    }

    function readActiveThemeVars() {
        const root = document.documentElement;
        if (!root) return {};
        const rs = root.style;
        const cs = window.getComputedStyle(root);

        const wzSolid = readCssVar(rs, cs, '--wz-solid');
        const wzText = readCssVar(rs, cs, '--wz-ui-text') || readCssVar(rs, cs, '--wz-text');
        const hasThemeSuite = Boolean(wzSolid) && root.getAttribute('data-wz-active') !== '0';

        const solidRgb = parseCssColor(wzSolid);
        const textRgb = parseCssColor(wzText);
        const isLight = solidRgb
            ? relativeLuminance(solidRgb) > 0.42
            : (textRgb ? relativeLuminance(textRgb) < 0.35 : false);

        if (!hasThemeSuite) {
            const nativeDark = root.getAttribute('data-wizz-theme') === 'dark' || !isLight;
            if (nativeDark) {
                return {
                    'color-scheme': 'dark',
                    '--th-bg': '#17171a',
                    '--th-surface': '#202025',
                    '--th-surface-alt': '#101013',
                    '--th-input-bg': '#232329',
                    '--th-input-focus-bg': '#28282f',
                    '--th-text': '#f4f4f5',
                    '--th-muted': '#a1a1aa',
                    '--th-line': 'rgba(255, 255, 255, 0.1)',
                    '--th-hover': 'rgba(255, 255, 255, 0.08)',
                    '--th-border': 'rgba(245, 196, 81, 0.36)',
                    '--th-border-grad': 'none',
                    '--th-border-w': '1px',
                    '--th-accent': '#f5c451',
                    '--th-accent-fg': '#141416',
                    '--th-accent-soft': 'rgba(245, 196, 81, 0.16)',
                    '--th-accent-border': 'rgba(245, 196, 81, 0.48)',
                    '--th-accent-text': '#fde68a',
                    '--th-radius': '12px',
                    '--th-btn-radius': '7px',
                    '--th-shadow': '0 20px 50px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.04) inset',
                    '--th-grad-img': 'none',
                    '--th-grad-size': '100% 100%',
                    '--th-grad-pos': '0 0',
                    '--th-grad-rep': 'no-repeat',
                    '--th-grad-att': 'scroll',
                };
            }
        }

        const wzMenuBg = readCssVar(rs, cs, '--wz-menu-modal-bg');
        const wzMenuGrad = readCssVar(rs, cs, '--wz-menu-modal-grad');
        const wzMenuTop = readCssVar(rs, cs, '--wz-menu-topbar-bg');
        const wzMenuCard = readCssVar(rs, cs, '--wz-menu-card-bg');
        const wzMenuInput = readCssVar(rs, cs, '--wz-menu-input-bg');
        const wzMenuBlur = readCssVar(rs, cs, '--wz-menu-blur');
        const hasMenuGlass = Boolean(hasThemeSuite && wzMenuBg);

        const solidBg = wzSolid || (isLight ? '#ffffff' : '#17171a');
        const bg = hasMenuGlass ? wzMenuBg : solidBg;
        const panel = readCssVar(rs, cs, '--wz-ui-panel') || (isLight ? '#f3f4f6' : '#202025');
        const text = wzText || (isLight ? '#14181f' : '#f4f4f5');
        const muted = readCssVar(rs, cs, '--wz-ui-muted') || (isLight ? '#526075' : '#9eafc8');
        const line = readCssVar(rs, cs, '--wz-ui-line') || (isLight ? 'rgba(20, 24, 31, 0.14)' : 'rgba(255, 255, 255, 0.14)');
        const hover = readCssVar(rs, cs, '--wz-ui-hover') || (isLight ? 'rgba(20, 24, 31, 0.08)' : 'rgba(255, 255, 255, 0.09)');
        const rawInput = readCssVar(rs, cs, '--wz-ui-input');
        const inputBg = (hasMenuGlass && wzMenuInput) ? wzMenuInput : (rawInput || (isLight ? 'rgba(20, 24, 31, 0.05)' : 'rgba(0, 0, 0, 0.28)'));
        const gold = readCssVar(rs, cs, '--wz-gold') || line;
        const borderGrad = readCssVar(rs, cs, '--wz-border-grad') || 'none';
        const borderWidth = readCssVar(rs, cs, '--wz-border-w') || '1px';
        const accentRaw = readCssVar(rs, cs, '--wz-sc') || readCssVar(rs, cs, '--crm-gold') || '#f5c451';
        const accentLink = readCssVar(rs, cs, '--wz-link') || accentRaw;

        const accentRgb = parseCssColor(accentRaw) || { r: 245, g: 196, b: 81 };
        const accentSolid = 'rgb(' + accentRgb.r + ', ' + accentRgb.g + ', ' + accentRgb.b + ')';
        const accentLum = relativeLuminance(accentRgb);
        const accentFg = accentLum > 0.36 ? '#141416' : '#ffffff';
        const accentSoft = 'rgba(' + accentRgb.r + ', ' + accentRgb.g + ', ' + accentRgb.b + ', ' + (isLight ? '0.14' : '0.16') + ')';
        const accentBorder = 'rgba(' + accentRgb.r + ', ' + accentRgb.g + ', ' + accentRgb.b + ', 0.48)';

        const gradImg = readCssVar(rs, cs, '--wz-grad-img') || 'none';
        const hasGrad = gradImg && gradImg !== 'none';
        const glassBlur = (hasMenuGlass && wzMenuBlur && wzMenuBlur !== 'none') ? wzMenuBlur : 'none';
        const glassGradImg = hasMenuGlass
            ? ((wzMenuGrad && wzMenuGrad !== 'none') ? wzMenuGrad : 'none')
            : (hasGrad ? gradImg : 'none');

        const surfaceRaised = (hasMenuGlass && wzMenuTop)
            ? wzMenuTop
            : (hasGrad ? (isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(18, 20, 26, 0.56)') : panel);
        const surfaceAlt = (hasMenuGlass && wzMenuCard)
            ? wzMenuCard
            : (hasGrad ? (isLight ? 'rgba(20, 24, 31, 0.08)' : 'rgba(0, 0, 0, 0.36)') : (isLight ? 'rgba(20, 24, 31, 0.06)' : 'rgba(0, 0, 0, 0.32)'));

        const radius = readCssVar(rs, cs, '--wz-ui-radius') || readCssVar(rs, cs, '--wz-radius') || '12px';
        const btnRadius = readCssVar(rs, cs, '--wz-ui-btn-radius') || '7px';
        const popupShadow = readCssVar(rs, cs, '--wz-popup-shadow') ||
            (isLight ? '0 18px 42px rgba(15, 23, 42, 0.2)' : '0 20px 50px rgba(0, 0, 0, 0.65)');

        return {
            'color-scheme': isLight ? 'light' : 'dark',
            '--th-bg': bg,
            '--th-solid-bg': solidBg,
            '--th-backdrop-blur': glassBlur,
            '--th-surface': surfaceRaised,
            '--th-surface-alt': surfaceAlt,
            '--th-input-bg': inputBg,
            '--th-input-focus-bg': isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.08)',
            '--th-text': text,
            '--th-muted': muted,
            '--th-line': line,
            '--th-hover': hover,
            '--th-border': gold,
            '--th-border-grad': borderGrad && borderGrad !== 'none' ? borderGrad : 'none',
            '--th-border-w': borderWidth,
            '--th-accent': accentSolid,
            '--th-accent-fg': accentFg,
            '--th-accent-soft': accentSoft,
            '--th-accent-border': accentBorder,
            '--th-accent-text': isLight ? accentLink : accentSolid,
            '--th-radius': radius,
            '--th-btn-radius': btnRadius,
            '--th-shadow': popupShadow,
            '--th-grad-img': glassGradImg,
            '--th-grad-size': '100% 100%',
            '--th-grad-pos': '0 0',
            '--th-grad-rep': 'no-repeat',
            '--th-grad-att': 'scroll',
        };
    }

    const themedBoxes = new Set();
    let themeSyncRaf = 0;
    let themeDebounceTimer = 0;
    let themeObserver = null;
    let lastThemeVars = null;
    let lastThemeKey = '';

    function getThemeVarsSnapshot() {
        const vars = readActiveThemeVars();
        const key = JSON.stringify(vars);
        if (key !== lastThemeKey || !lastThemeVars) {
            lastThemeKey = key;
            lastThemeVars = vars;
        }
        return { vars: lastThemeVars, key: lastThemeKey };
    }

    function writeThemeVarsToBox(box, vars, key) {
        if (!box) return;
        if (box._tmAppliedThemeKey === key) return;
        box._tmAppliedThemeKey = key;
        for (const [k, v] of Object.entries(vars)) {
            box.style.setProperty(k, v);
        }
        const hasBGrad = Boolean(vars['--th-border-grad'] && vars['--th-border-grad'] !== 'none');
        box.setAttribute('data-has-border-grad', hasBGrad ? '1' : '0');
    }

    function applyThemeToBox(box) {
        if (!box) return;
        const { vars, key } = getThemeVarsSnapshot();
        writeThemeVarsToBox(box, vars, key);
    }

    function syncAllThemedBoxes() {
        themeSyncRaf = 0;
        const { vars, key } = getThemeVarsSnapshot();
        themedBoxes.forEach((box) => {
            if (!box.isConnected) {
                themedBoxes.delete(box);
                return;
            }
            writeThemeVarsToBox(box, vars, key);
        });
    }

    function scheduleThemeSync() {
        if (themeSyncRaf || themeDebounceTimer) return;
        themeDebounceTimer = setTimeout(() => {
            themeDebounceTimer = 0;
            if (!themeSyncRaf) {
                themeSyncRaf = requestAnimationFrame(syncAllThemedBoxes);
            }
        }, 120);
    }

    function initThemeObserver() {
        if (!document.documentElement || typeof MutationObserver !== 'function') return;
        themeObserver = new MutationObserver(scheduleThemeSync);
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['style', 'data-wizz-theme', 'data-wz-active', 'class'],
        });
    }

    if (document.documentElement) {
        initThemeObserver();
    } else {
        document.addEventListener('DOMContentLoaded', initThemeObserver, { once: true });
    }

    // ============================================================ SECTION 5: Unified Print Templates & Preview Engine
    const UNIFIED_FIELDS = [
        { key: '__customerGroup', type: 'section-header', title: 'Customer & Assignment' },
        { key: 'customer', label: 'Customer', type: 'text', placeholder: 'e.g. Richard Rampersad' },
        { key: 'phone', label: 'Contact number', type: 'text', placeholder: 'e.g. 868-306-2961' },
        { key: 'email', label: 'Customer email', type: 'text', placeholder: 'Detected from ticket <small> or type manually', full: true },
        { key: 'price', label: 'Price / Total', type: 'text', placeholder: 'e.g. TT$ 469.00' },
        { key: 'techAssigned', label: 'Tech Assigned', type: 'text', placeholder: 'Tech name' },
        { key: '__deviceGroup', type: 'section-header', title: 'Device & Service Info' },
        { key: 'branch', label: 'Branch (Origin)', type: 'select', options: BRANCH_OPTIONS, placeholderOption: 'Select branch...' },
        { key: 'requestType', label: 'Request type', type: 'select', options: REQUEST_TYPE_OPTIONS },
        { key: 'subject', label: 'Subject', type: 'text', placeholder: 'e.g. No power / hinge screws', full: true },
        { key: 'category', label: 'Category', type: 'select', options: CATEGORY_OPTIONS },
        { key: 'priority', label: 'Priority', type: 'select', options: PRIORITY_OPTIONS },
        { key: 'device', label: 'Device / model', type: 'text', placeholder: 'e.g. ASUS X751M' },
        { key: 'serial', label: 'Serial number', type: 'text', placeholder: 'Serial number on device' },
        { key: 'accessories', label: 'Accessories received', type: 'text', placeholder: 'e.g. + Charger, Bag' },
        { key: 'invoice', label: 'Invoice reference', type: 'text', placeholder: 'e.g. INV-2026-11408' },
        { key: 'warranty', label: 'Under warranty', type: 'switch', full: true },
        { key: 'workDone', label: 'Work done (optional)', type: 'text', placeholder: 'Leave blank for ruled work lines', full: true },
        { key: 'diagnosticFeePaid', label: 'Diagnostic-Fee Paid (Non-Refundable)', type: 'tri-check', full: true },
        { key: 'itemChecked', label: 'Item Checked', type: 'tri-check', full: true },
        { key: 'transferToServiceCenter', label: 'Transfer to Service Center', type: 'tri-check', full: true },
        {
            key: '__transferGroup',
            type: 'section-header',
            title: 'Inter-Branch Transfer',
            isTransferHeader: true,
        },
        {
            key: 'toBranch',
            label: 'Transfer to branch',
            type: 'select',
            options: BRANCH_OPTIONS,
            placeholderOption: 'None (same branch)',
            swapTarget: 'branch',
            isTransferField: true,
        },
        {
            key: 'sentToTechnician',
            label: 'Sent to technician (ATT)',
            type: 'select',
            options: TECHNICIAN_OPTIONS,
            isTransferField: true,
        },
        {
            key: 'equipmentItems',
            label: 'Equipment Received',
            type: 'equipment',
            full: true,
            isTransferField: true,
        },
        { key: 'description', label: 'Reported problems / service notes', type: 'textarea', placeholder: 'Service details or reported problems', full: true },
        { key: 'disclaimers', label: 'Repair Service Disclaimers', type: 'disclaimers', full: true },
    ];

    function getSelectedDisclaimers(data) {
        const keys = Array.isArray(data && data.disclaimers) ? data.disclaimers : [];
        return REPAIR_DISCLAIMERS.filter((d) => keys.includes(d.key));
    }

    const BASE_LOGO_URL = 'https://crm.thewizzcomputers.com/wizz-logo.png?v=crm-030';
    let cachedLogoDataUrl = '';
    let cachedLogoFetchPromise = null;
    function resolveLogoUrl() {
        return cachedLogoDataUrl || BASE_LOGO_URL;
    }

    function renderSpecCell(label, val, options) {
        const opts = options || {};
        const trimmed = normalizeNotProvidedText(val);
        const isEmpty = !trimmed;
        const spanCls = opts.span === 2 ? ' span2' : opts.span === 3 ? ' span3' : '';
        const cls = [
            'spec-val',
            opts.mono ? 'mono' : '',
            opts.wrap ? 'wrap' : '',
            isEmpty ? 'muted' : '',
        ].filter(Boolean).join(' ');

        return '<div class="spec-cell' + spanCls + '">' +
            '<div class="spec-label">' + escapeHtml(label) + '</div>' +
            '<div class="' + cls + '">' + (isEmpty ? escapeHtml(opts.emptyText || 'Not specified') : escapeHtml(trimmed)) + '</div>' +
            '</div>';
    }

    function computeAutoscaleTextFactor(descriptionText, autoscaleEnabled) {
        if (!autoscaleEnabled) return 1;
        const len = String(descriptionText || '').length;
        if (len > 900) return 0.72;
        if (len > 620) return 0.80;
        if (len > 380) return 0.88;
        if (len > 220) return 0.94;
        return 1;
    }

    function detectScanEquipmentKind(data) {
        const hay = [
            (data && data.category) || '',
            (data && data.device) || '',
            (data && data.subject) || '',
        ].join(' ').toLowerCase();
        if (/\b(printer|scanner|epson|canon|pixma|ecotank|deskjet|laserjet|inkjet|brother)\b/.test(hay) || /printer/i.test((data && data.category) || '')) {
            return 'printer';
        }
        if (/\b(monitor|display)\b/.test(hay) && !/\b(laptop|notebook|cpu|desktop|pc)\b/.test(hay)) {
            return 'monitor';
        }
        if (/\b(laptop|notebook|macbook|pavilion|inspiron|thinkpad|ideapad|vivobook|zenbook|legion|victus|nitro|predator|aspire|elitebook|probook|latitude|xps|chromebook)\b/.test(hay)) {
            return 'laptop';
        }
        if (/\b(cpu|desktop|pc|tower|workstation|optiplex|thinkcentre|ryzen|intel|motherboard)\b/.test(hay) || (data && data.ticketCategory === 'build')) {
            return 'cpu';
        }
        return 'other';
    }

    function normalizeTriCheckState(val) {
        if (val === 'yes' || val === true) return 'yes';
        if (val === 'no' || val === false) return 'no';
        if (val === 'blank') return 'blank';
        const s = String(val || '').trim().toLowerCase();
        if (s === 'yes' || s === 'true' || s === 'on' || s === '1') return 'yes';
        if (s === 'no' || s === 'false' || s === 'off' || s === '0') return 'no';
        if (s === 'blank' || s === 'none' || s === 'clear') return 'blank';
        return '';
    }

    function resolveTriCheckPair(explicitVal, fallbackBoolOrTri) {
        const norm = normalizeTriCheckState(explicitVal);
        if (norm) {
            return { state: norm, yes: norm === 'yes', no: norm === 'no' };
        }
        const fbNorm = normalizeTriCheckState(fallbackBoolOrTri);
        if (fbNorm) {
            return { state: fbNorm, yes: fbNorm === 'yes', no: fbNorm === 'no' };
        }
        return { state: 'blank', yes: false, no: false };
    }

    function getEffectiveTriCheckState(key, dataObj) {
        const d = dataObj || {};
        if (key === 'diagnosticFeePaid') {
            const diagNum = parseMoneyNumber(d.diagnosticFee);
            return resolveTriCheckPair(d.diagnosticFeePaid, (Number.isFinite(diagNum) && diagNum > 0) ? 'yes' : 'blank').state;
        }
        if (key === 'itemChecked') {
            return resolveTriCheckPair(d.itemChecked, 'blank').state;
        }
        if (key === 'transferToServiceCenter') {
            const toB = normalizeBranchName(d.toBranch || '');
            const att = String(d.sentToTechnician || '').trim();
            const active = Boolean(toB || (att && att.toLowerCase() !== 'unassigned') || d.hideAttBox === false);
            return resolveTriCheckPair(d.transferToServiceCenter, active ? 'yes' : 'no').state;
        }
        return normalizeTriCheckState(d[key]) || 'blank';
    }

    function renderScanCheckbox(checked) {
        return '<span class="t-cb' + (checked ? ' checked' : '') + '">' + (checked ? '&#10003;' : '') + '</span>';
    }

    function buildTransferTechHalfHTML(data, timestamp) {
        const fromBranch = normalizeBranchName(data.branch || '');
        const toBranchVal = normalizeBranchName(data.toBranch || '');
        const attTechRaw = String(data.sentToTechnician || '').trim();
        const hasAttTech = Boolean(attTechRaw && attTechRaw.toLowerCase() !== 'unassigned');
        const isBuildTicket = Boolean(data && data.ticketCategory === 'build');
        const isFullPage = isCustomerCopyDisabled(data);
        const logoUrl = resolveLogoUrl();
        const ticketIdText = String(data.ticketId || '').trim() || '';
        const transactionNoText = /^TK-\d+$/i.test(ticketIdText) ? '' : ticketIdText;
        const dateInText = String(timestamp || '').split(',')[0].trim() || new Date().toLocaleDateString();

        const accessoriesText = normalizeNotProvidedText(data.accessories || '');
        const deviceVal = normalizeNotProvidedText(data.device || '');
        const deviceWithAcc = accessoriesText
            ? (deviceVal || 'Device') + ' (' + accessoriesText + ')'
            : deviceVal;

        const customerName = normalizeNotProvidedText(data.customer || '');
        const phoneText = normalizeNotProvidedText(data.phone || '') || '';
        const emailText = normalizeNotProvidedText(data.email || '');
        const invoiceText = normalizeNotProvidedText(data.invoice || '');
        const techNameText = normalizeNotProvidedText(data.techAssigned || '') || '';
        const serialText = normalizeNotProvidedText(data.serial || '');
        const priceText = String(data.price || '').trim();

        const warrantyVal = typeof data.warranty === 'boolean' ? data.warranty : null;
        const warrantyYes = warrantyVal === true;
        const warrantyNo = warrantyVal === false;

        const subjectText = normalizeNotProvidedText(data.subject || '');
        const rawDesc = String(data.description || '').trim();
        const reportedCombined = subjectText && rawDesc && !rawDesc.toLowerCase().includes(subjectText.toLowerCase())
            ? subjectText + ' — ' + rawDesc
            : (rawDesc || subjectText || '');
        const textScale = computeAutoscaleTextFactor(reportedCombined, data.autoscale !== false);
        const reportedFontPx = Math.min(isFullPage ? 10.6 : 9.4, 10.4 * textScale).toFixed(1);

        const workDoneText = String(data.workDone || '').trim();
        const selectedDisclaimers = getSelectedDisclaimers(data);
        const filledParts = sanitizeBuildParts(data && data.buildParts)
            .filter((p) => p.part.trim() || p.serial.trim() || p.qty.trim() || p.price.trim());
        const diagNum = parseMoneyNumber(data && data.diagnosticFee);
        const svcNum = parseMoneyNumber(data && data.serviceCharge);
        const diagFeeVal = Number.isFinite(diagNum) ? diagNum : 0;
        const svcChargeVal = Number.isFinite(svcNum) ? svcNum : 0;
        const diagPaid = diagFeeVal > 0;
        const chargeNoteText = String((data && data.chargeNote) || '').trim();
        const hasFilledFees = diagFeeVal > 0 || svcChargeVal > 0;

        const totalPartRows = Math.max(isFullPage ? 5 : 4, filledParts.length);
        let partsRowsHtml = '';
        let computedPartsSum = 0;
        let hasAnyCost = false;
        for (let i = 0; i < totalPartRows; i++) {
            const p = filledParts[i];
            if (p) {
                const qtyDisplay = p.qty.trim() || '1';
                const priceNum = parseMoneyNumber(p.price);
                const extNum = computePartExtended(p.qty, p.price);
                const priceDisplay = Number.isFinite(priceNum) ? formatMoneyAmount(priceNum) : p.price;
                const extDisplay = Number.isFinite(extNum) ? formatMoneyAmount(extNum) : p.extended;
                if (Number.isFinite(extNum)) {
                    computedPartsSum += extNum;
                    hasAnyCost = true;
                } else if (Number.isFinite(priceNum)) {
                    computedPartsSum += priceNum;
                    hasAnyCost = true;
                }
                partsRowsHtml += '<tr><td>' + escapeHtml(p.part) + '</td><td class="mono">' + escapeHtml(normalizeNotProvidedText(p.serial)) + '</td><td class="qty">' + escapeHtml(qtyDisplay) + '</td><td class="num">' + escapeHtml(priceDisplay) + '</td><td class="num">' + escapeHtml(extDisplay) + '</td></tr>';
            } else {
                partsRowsHtml += '<tr><td></td><td></td><td class="qty"></td><td class="num"></td><td class="num"></td></tr>';
            }
        }

        const grandTicketTotal = computedPartsSum + diagFeeVal + svcChargeVal;
        const totalDueDisplay = (hasAnyCost || hasFilledFees)
            ? '<span class="total-due-filled">' + formatMoneyAmount(grandTicketTotal) + '</span>'
            : (priceText ? '<span class="total-due-filled">' + escapeHtml(priceText.replace(/^TT\$\s*/i, '')) + '</span>' : '<span class="tf-total-line"></span>');

        const branchLower = fromBranch.toLowerCase();
        const extraBranchChecked = ['Couva', 'Tunapuna', 'Pennywise Plaza'].find((b) => b.toLowerCase() === branchLower) || '';

        const resolvedEqRows = resolveEquipmentRowsFromData(data);
        const eqRowsHtml = resolvedEqRows.map((row) => {
            const kindMeta = EQUIPMENT_KINDS.find((k) => k.kind === row.kind) || EQUIPMENT_KINDS[EQUIPMENT_KINDS.length - 1];
            const modelFill = row.model ? escapeHtml(row.model) : '';
            const serialFill = row.serial ? escapeHtml(normalizeNotProvidedText(row.serial)) : '';
            return '<div class="tf-equip-row">' +
                '<div class="tf-eq-left-cell">' +
                    '<span class="tf-eq-name">' + kindMeta.label + '</span>' +
                    renderScanCheckbox(Boolean(row.checked)) +
                    '<span class="tf-eq-line">' + modelFill + '</span>' +
                '</div>' +
                '<div class="tf-eq-right-cell">' +
                    '<span class="tf-fill mono bold tf-serial-line">' + serialFill + '</span>' +
                '</div>' +
            '</div>';
        }).join('');

        const sigs = (data && data.signatures) || {};
        const renderSigImg = (src, alt) =>
            src && String(src).startsWith('data:image/')
                ? '<img class="sig-img" src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '" />'
                : '';
        const customerSigContent = renderSigImg(sigs.customer, 'Customer Signature') ||
            (data && data.customerDroppedOffSigned
                ? '<span class="sig-physical-stamp">Dropped Off · Signed</span>'
                : '');
        const personnelSigContent = renderSigImg(sigs.personnel, 'The Wizz Computers Personnel Signature');

        const attFirstName = hasAttTech ? (attTechRaw.split(/\s+/)[0] || attTechRaw).toUpperCase() : '';
        let attRailText = '';
        if (attFirstName && toBranchVal) {
            attRailText = 'ATTN: ' + attFirstName + ' (' + toBranchVal.toUpperCase() + ')';
        } else if (attFirstName) {
            attRailText = 'ATTN: ' + attFirstName;
        } else if (toBranchVal) {
            attRailText = 'ATTN: SERVICE CENTER (' + toBranchVal.toUpperCase() + ')';
        }
        const isAttBlank = !attRailText;
        const displayAttRailText = attRailText || 'ATTN: ________________________';
        const attLen = displayAttRailText.length;
        const attFontPx = isFullPage
            ? (attLen <= 18 ? 58 : attLen <= 26 ? 46 : attLen <= 34 ? 36 : 28)
            : (attLen <= 20 ? 33 : attLen <= 28 ? 27 : attLen <= 36 ? 22 : 18);

        const disclaimersSummary = selectedDisclaimers.length > 0
            ? '<div class="tf-disclaimer-line"><strong>Disclaimers Accepted:</strong> ' + selectedDisclaimers.map((d) => '&#9745; ' + escapeHtml(d.title)).join(' &middot; ') + '</div>'
            : '';

        const feeSummaryLine = (hasFilledFees || chargeNoteText)
            ? '<div class="tf-fee-bar">' +
                '<span>Parts: <strong>TT$ ' + formatMoneyAmount(computedPartsSum) + '</strong></span>' +
                '<span>Diag: <strong>TT$ ' + formatMoneyAmount(diagFeeVal) + '</strong></span>' +
                '<span>Service: <strong>TT$ ' + formatMoneyAmount(svcChargeVal) + '</strong></span>' +
                (chargeNoteText ? '<span class="tf-fee-note">Note: ' + escapeHtml(chargeNoteText) + '</span>' : '') +
              '</div>'
            : '';

        const transferCenterActive = Boolean(toBranchVal || hasAttTech || data.hideAttBox === false);
        const diagFeePair = resolveTriCheckPair(data && data.diagnosticFeePaid, diagPaid ? 'yes' : 'blank');
        const itemCheckedPair = resolveTriCheckPair(data && data.itemChecked, 'blank');
        const transferServicePair = resolveTriCheckPair(data && data.transferToServiceCenter, transferCenterActive ? 'yes' : 'no');

        const renderClassicSigRow = (topSigLeft, topSigRight, withDateText) =>
            '<div class="tf-sig-classic">' +
                '<div class="tf-sig-col left">' +
                    '<div class="tf-sig-slot">' + topSigLeft + '</div>' +
                    '<div class="tf-sig-caption">Customer Signature</div>' +
                '</div>' +
                '<div class="tf-sig-col mid">' +
                    '<div class="tf-sig-slot">' + (withDateText ? '<span class="tf-sig-date">' + escapeHtml(withDateText) + '</span>' : '') + '</div>' +
                    '<div class="tf-sig-caption">Date</div>' +
                '</div>' +
                '<div class="tf-sig-col right">' +
                    '<div class="tf-sig-slot">' + topSigRight + '</div>' +
                    '<div class="tf-sig-caption">Wizz Computers Personnel</div>' +
                '</div>' +
            '</div>';

        return '<div class="ticket-half tech-half transfer-tech-half' + (isFullPage ? ' is-full-page' : '') + '">' +
            '<div class="transfer-sheet">' +
                '<div class="transfer-form-main">' +
                    '<div class="tf-top-wrap">' +
                        '<div class="tf-letterhead">' +
                            '<div class="tf-brand-row">' +
                                '<div class="logo">' +
                                    '<img src="' + logoUrl + '" alt="The Wizz Computers Ltd" width="1771" height="888" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'flex\';" />' +
                                    '<div class="logo-fallback" aria-hidden="true"><span class="logo-mark">W</span><div class="logo-wordmark"><strong>The Wizz Computers</strong><span>Ltd</span></div></div>' +
                                '</div>' +
                                '<div class="tf-estore"><span>Check out our E-store</span><strong>www.wizzbizz.biz</strong></div>' +
                            '</div>' +
                            '<div class="tf-dir-col">' +
                                '<div class="tf-dir-grid">' +
                                    '<span>San Fernando, 34 Todd Street</span><span>Tel: 652/653/657-7000</span><span>Fax: 652-7763</span>' +
                                    '<span>Port of Spain, 11 Edward Street</span><span>Tel: 624/625-7000</span><span>Fax: 623-7001</span>' +
                                    '<span>Point Lisas, Atlantic Plaza</span><span>Tel: 636-7000, 679-1970</span><span>Fax: 679-7000</span>' +
                                    '<span>El Socorro, 3 Churchill Roosevelt Hwy</span><span>Tel: 638/674-7000</span><span>Fax: 674-4303</span>' +
                                    '<span>Arima, Devenish Street</span><span>Tel: 667-6285</span><span>Fax: 664-3589</span>' +
                                    '<span>Penal, 1344 SS Erin Road</span><span>Tel: 647-7000</span><span>Fax: 647-6000</span>' +
                                '</div>' +
                                '<div class="tf-dir-web">Website: <strong>www.thewizz.com</strong> &nbsp;&nbsp; Email: <strong>sales@thewizz.com</strong></div>' +
                            '</div>' +
                        '</div>' +
                        '<div class="tf-tagline">Bringing Affordability to Technology</div>' +

                        '<div class="tf-title-band">' +
                            '<div class="tf-title-spacer"></div>' +
                            '<div class="tf-title-center">' +
                                '<span class="tf-main-title">' + (isBuildTicket ? 'SERVICE / BUILD TRANSFER FORM' : 'SERVICE / REPAIR FORM') + '</span>' +
                            '</div>' +
                            '<div class="tf-branch-grid">' +
                                '<span class="tf-branch-opt"><span>PT. LISAS</span>' + renderScanCheckbox(branchLower === 'pt. lisas') + '</span>' +
                                '<span class="tf-branch-opt"><span>P.O.S</span>' + renderScanCheckbox(branchLower === 'port of spain') + '</span>' +
                                '<span class="tf-branch-opt"><span>SAN F&apos;DO</span>' + renderScanCheckbox(branchLower === 'san fernando') + '</span>' +
                                '<span class="tf-branch-opt"><span>CHAG</span>' + renderScanCheckbox(branchLower === 'chaguanas') + '</span>' +
                                '<span class="tf-branch-opt tf-branch-penal"><span>Penal</span>' + renderScanCheckbox(branchLower === 'penal') + '</span>' +
                                (extraBranchChecked ? '<span class="tf-branch-opt tf-branch-extra"><span>' + escapeHtml(extraBranchChecked) + '</span>' + renderScanCheckbox(true) + '</span>' : '') +
                            '</div>' +
                        '</div>' +

                        '<div class="tf-info-rows">' +
                            '<div class="tf-line-row">' +
                                '<div class="tf-fill-pair grow-2"><span class="tf-lbl">Customer Name:</span><span class="tf-fill bold">' + escapeHtml(customerName) + '</span></div>' +
                                '<div class="tf-fill-pair grow-1"><span class="tf-lbl">Transaction No:</span><span class="tf-fill mono bold">' + escapeHtml(transactionNoText) + '</span></div>' +
                            '</div>' +
                            '<div class="tf-line-row">' +
                                '<div class="tf-fill-pair grow-2">' +
                                    '<span class="tf-lbl">Phone #: (H):</span><span class="tf-fill short"></span>' +
                                    '<span class="tf-lbl">(W):</span><span class="tf-fill short"></span>' +
                                    '<span class="tf-lbl">(C):</span><span class="tf-fill mono">' + escapeHtml(phoneText) + '</span>' +
                                '</div>' +
                                '<div class="tf-fill-pair grow-1"><span class="tf-lbl">Date In:</span><span class="tf-fill mono">' + escapeHtml(dateInText) + '</span></div>' +
                            '</div>' +
                            '<div class="tf-line-row">' +
                                '<div class="tf-check-pair"><span class="tf-lbl">Equipment Under Warranty:</span> YES ' + renderScanCheckbox(warrantyYes) + ' &nbsp;NO ' + renderScanCheckbox(warrantyNo) + '</div>' +
                                '<div class="tf-fill-pair grow-1"><span class="tf-lbl">INVOICE NO.</span><span class="tf-fill mono">' + escapeHtml(invoiceText) + '</span></div>' +
                                '<div class="tf-fill-pair grow-1"><span class="tf-lbl">INVOICE DATE</span><span class="tf-fill"></span></div>' +
                            '</div>' +
                        '</div>' +

                        '<div class="tf-reported-section">' +
                            '<div class="tf-reported-lbl">Reported Problems:</div>' +
                            '<div class="tf-reported-ruled">' +
                                '<div class="tf-reported-val" data-font-px="' + reportedFontPx + '" style="font-size:' + reportedFontPx + 'px;">' +
                                    escapeHtml(reportedCombined) +
                                    (emailText ? '  [Email: ' + escapeHtml(emailText) + ']' : '') +
                                '</div>' +
                            '</div>' +
                        '</div>' +

                        '<div class="tf-checks-grid">' +
                            '<div class="tf-checks-left">' +
                                '<div class="tf-chk-line"><span class="tf-chk-lbl">Diagnostic-Fee Paid (Non-Refundable):</span><span class="tf-chk-yn">Yes ' + renderScanCheckbox(diagFeePair.yes) + ' &nbsp;&nbsp;No ' + renderScanCheckbox(diagFeePair.no) + '</span></div>' +
                                '<div class="tf-chk-line"><span class="tf-chk-lbl">Item Checked:</span><span class="tf-chk-yn">Yes ' + renderScanCheckbox(itemCheckedPair.yes) + ' &nbsp;&nbsp;No ' + renderScanCheckbox(itemCheckedPair.no) + '</span></div>' +
                                '<div class="tf-chk-line"><span class="tf-chk-lbl">Transfer to Service Center:</span><span class="tf-chk-yn">Yes ' + renderScanCheckbox(transferServicePair.yes) + ' &nbsp;&nbsp;No ' + renderScanCheckbox(transferServicePair.no) + '</span></div>' +
                            '</div>' +
                            '<div class="tf-checks-right">' +
                                '<div class="tf-fill-pair"><span class="tf-lbl">Amount:- $</span><span class="tf-fill mono">' + (diagPaid ? formatMoneyAmount(diagFeeVal) : '') + '</span></div>' +
                            '</div>' +
                        '</div>' +

                        '<div class="tf-equip-section">' +
                            '<div class="tf-equip-head-row">' +
                                '<div class="tf-equip-head"><strong>Equipment Received</strong><div class="tf-subhead">BRAND &amp; MODEL NO.</div></div>' +
                                '<div class="tf-serial-head">SERIAL NO.</div>' +
                            '</div>' +
                            eqRowsHtml +
                            '<div class="tf-equip-tech-row">' +
                                '<div></div>' +
                                '<div class="tf-fill-pair"><span class="tf-lbl">Tech&apos;s Name:-</span><span class="tf-fill bold">' + escapeHtml(techNameText) + '</span></div>' +
                            '</div>' +
                        '</div>' +

                        '<div class="tf-terms-box">' +
                            '<div class="tf-terms-title">TERMS OF SERVICE AGREEMENT:</div>' +
                            '<div class="tf-terms-body">I hereby state the above information is correct, and give The Wizz repair/service department permission to service my computer equipment. I will not hold The Wizz responsible for any data loss during the repair of hardware or software. The risk of data loss is always present through factors both predictable and unforeseen; I have been advised to backup all important data, prior to releasing my system to The Wizz for repair. The Wizz assumes no responsibility whatsoever for CD&apos;s and or other software Left in the drives.</div>' +
                            disclaimersSummary +
                        '</div>' +

                        renderClassicSigRow(customerSigContent, personnelSigContent, '') +
                    '</div>' +

                    '<div class="tf-bottom-wrap">' +
                        '<div class="tf-work-section">' +
                            '<div class="tf-work-lbl">Work Done:-</div>' +
                            '<div class="tf-work-ruled">' +
                                (workDoneText ? '<div class="tf-work-val">' + escapeHtml(workDoneText) + '</div>' : '') +
                            '</div>' +
                        '</div>' +

                        '<table class="tf-parts-table">' +
                            '<thead><tr><th class="part">Replacement Part</th><th class="sn">Serial Number</th><th class="qty">Qty</th><th class="num">Unit Cost ($)</th><th class="num">Total Cost ($)</th></tr></thead>' +
                            '<tbody>' + partsRowsHtml + '</tbody>' +
                        '</table>' +

                        '<div class="tf-status-row">' +
                            '<div><strong>Job Status (To be done by Technician):</strong> &nbsp;Completed ' + renderScanCheckbox(false) + ' &nbsp;&nbsp;Incomplete ' + renderScanCheckbox(false) + '</div>' +
                            '<div><strong>Total Due :</strong> &nbsp;&nbsp;$' + totalDueDisplay + '</div>' +
                        '</div>' +
                        feeSummaryLine +

                        '<div class="tf-complete-ack">I hereby acknowledge the satisfactory completion of the above work, and agree by Signature to the contents and terms of this document,</div>' +
                        renderClassicSigRow(customerSigContent, personnelSigContent, '') +
                        '<div class="tf-disposal-line">ITEMS NOT COLLECTED WITHIN 30 DAYS WOULD BE DISPOSED AT OWNER&apos;S EXPENSE</div>' +
                    '</div>' +
                '</div>' +
                '<div class="transfer-att-rail">' +
                    '<div class="transfer-att-text' + (isAttBlank ? ' is-blank' : '') + '" data-font-px="' + attFontPx + '" style="font-size:' + attFontPx + 'px;">' + escapeHtml(displayAttRailText) + '</div>' +
                '</div>' +
            '</div>' +
        '</div>';
    }

    function buildTechHalfHTML(data, timestamp) {
        const showAtt = !data.hideAttBox;
        if (showAtt) {
            return buildTransferTechHalfHTML(data, timestamp);
        }
        const transfer = isTransferActive(data);
        const fromBranch = normalizeBranchName(data.branch || '') || 'Not selected';
        const priceText = String(data.price || '').trim();
        const requestText = normalizeNotProvidedText(data.requestType || '') || 'Not specified';
        const selectedDisclaimers = getSelectedDisclaimers(data);
        const ticketIdBadge = data.ticketId ? '<span class="ticket-id-tag">' + escapeHtml(data.ticketId) + '</span>' : '';
        const logoUrl = resolveLogoUrl();

        const accessoriesText = normalizeNotProvidedText(data.accessories || '');
        const deviceVal = normalizeNotProvidedText(data.device || '');
        const deviceWithAcc = accessoriesText
            ? (deviceVal || 'Device') + ' (' + accessoriesText + ')'
            : deviceVal;

        const invoiceText = normalizeNotProvidedText(data.invoice || '');
        const invoiceWarrantyVal = invoiceText
            ? invoiceText + ' · Warranty: ' + (data.warranty ? 'Yes' : 'No')
            : 'N/A · Warranty: ' + (data.warranty ? 'Yes' : 'No');

        const routeBarHtml =
            '<div class="route-bar">' +
                '<div class="route-stop"><span class="route-label">Branch</span><span class="route-val">' + escapeHtml(fromBranch) + '</span></div>' +
                '<div class="route-stop"><span class="route-label">Request Type</span><span class="route-val compact">' + escapeHtml(requestText) + '</span></div>' +
                '<div class="route-stop highlight"><span class="route-label">Est. Price / Total</span><span class="route-val mono">' + escapeHtml(priceText || 'Not set') + '</span></div>' +
            '</div>';

        const row3Html =
            renderSpecCell('Subject', data.subject || '', { span: 2 }) +
            renderSpecCell('Tech Assigned', data.techAssigned || '', { emptyText: 'Unassigned' });

        const specGridHtml =
            '<div class="spec-grid-3">' +
                renderSpecCell('Customer', data.customer || '', { emptyText: 'Not selected' }) +
                renderSpecCell('Contact Number', data.phone || '', { mono: true, emptyText: 'N/A' }) +
                renderSpecCell('Category', data.category || '') +
                renderSpecCell('Device / Model & Acc.', deviceWithAcc) +
                renderSpecCell('Serial Number', data.serial || '', { mono: true, emptyText: 'N/A' }) +
                renderSpecCell('Invoice / Warranty', invoiceWarrantyVal, { mono: true }) +
                row3Html +
            '</div>';

        const mainDesc = String(data.description || '').trim() || '—';
        const workDoneText = String(data.workDone || '').trim();
        const textScale = computeAutoscaleTextFactor(mainDesc, data.autoscale !== false);
        const reportedFontPx = (10.6 * textScale).toFixed(1);

        const isBuildTicket = data && data.ticketCategory === 'build';
        const filledParts = sanitizeBuildParts(data && data.buildParts)
            .filter((p) => p.part.trim() || p.serial.trim() || p.qty.trim() || p.price.trim());
        const diagNum = parseMoneyNumber(data && data.diagnosticFee);
        const svcNum = parseMoneyNumber(data && data.serviceCharge);
        const chargeNoteText = String((data && data.chargeNote) || '').trim();
        const hasFilledFees = (Number.isFinite(diagNum) && diagNum > 0) || (Number.isFinite(svcNum) && svcNum > 0);
        const hasChargeBreakdown = filledParts.length > 0 || hasFilledFees || Boolean(chargeNoteText);

        const totalPartRows = Math.max(hasChargeBreakdown ? 3 : 4, filledParts.length);
        let partsRowsHtml = '';
        let computedPartsSum = 0;
        let hasAnyCost = false;
        for (let i = 0; i < totalPartRows; i++) {
            const p = filledParts[i];
            if (p) {
                const qtyDisplay = p.qty.trim() || '1';
                const priceNum = parseMoneyNumber(p.price);
                const extNum = computePartExtended(p.qty, p.price);
                const priceDisplay = Number.isFinite(priceNum) ? formatMoneyAmount(priceNum) : p.price;
                const extDisplay = Number.isFinite(extNum) ? formatMoneyAmount(extNum) : p.extended;
                if (Number.isFinite(extNum)) {
                    computedPartsSum += extNum;
                    hasAnyCost = true;
                } else if (Number.isFinite(priceNum)) {
                    computedPartsSum += priceNum;
                    hasAnyCost = true;
                }
                partsRowsHtml += '<tr><td>' + escapeHtml(p.part) + '</td><td class="mono">' + escapeHtml(normalizeNotProvidedText(p.serial)) + '</td><td class="qty">' + escapeHtml(qtyDisplay) + '</td><td class="num">' + escapeHtml(priceDisplay) + '</td><td class="num">' + escapeHtml(extDisplay) + '</td></tr>';
            } else {
                partsRowsHtml += '<tr><td></td><td></td><td class="qty"></td><td class="num"></td><td class="num"></td></tr>';
            }
        }

        const diagFeeVal = Number.isFinite(diagNum) ? diagNum : 0;
        const svcChargeVal = Number.isFinite(svcNum) ? svcNum : 0;
        const grandTicketTotal = computedPartsSum + diagFeeVal + svcChargeVal;
        const totalDueDisplay = (hasAnyCost || hasFilledFees)
            ? '<span class="total-due-filled">' + formatMoneyAmount(grandTicketTotal) + '</span>'
            : '<span class="total-due-line"></span>';

        const chargesSummaryHtml = hasChargeBreakdown
            ? '<div class="bench-charges-bar">' +
                '<div class="bench-charge-item"><span>Parts Total</span><strong>TT$ ' + formatMoneyAmount(computedPartsSum) + '</strong></div>' +
                '<div class="bench-charge-item"><span>Diagnostic Fee</span><strong>TT$ ' + formatMoneyAmount(diagFeeVal) + '</strong></div>' +
                '<div class="bench-charge-item"><span>Service Charge</span><strong>TT$ ' + formatMoneyAmount(svcChargeVal) + '</strong></div>' +
              '</div>' +
              (chargeNoteText
                  ? '<div class="bench-charge-note"><strong>Change Note:</strong> ' + escapeHtml(chargeNoteText) + '</div>'
                  : '')
            : '<div class="bench-status-bar"><span><strong>Total Due:</strong> $ ' + totalDueDisplay + '</span></div>';

        const partColHeading = isBuildTicket
            ? 'Installed / Replaced Part'
            : (hasChargeBreakdown ? 'Part Used' : 'Replacement Part');
        const costColHeading = hasChargeBreakdown ? 'Unit Cost (TT$)' : 'Price ($)';
        const lineColHeading = hasChargeBreakdown ? 'Line Total (TT$)' : 'Extended ($)';

        const benchBoxHtml =
            '<div class="bench-box">' +
                '<div class="reported-section">' +
                    '<div class="reported-label">' + (isBuildTicket ? 'Build / Replacement Specifications &amp; Notes' : 'Reported Problems / Service Notes') + '</div>' +
                    '<div class="reported-text" data-font-px="' + reportedFontPx + '" style="font-size:' + reportedFontPx + 'px;">' + escapeHtml(mainDesc) + '</div>' +
                '</div>' +
                '<div class="work-done-section">' +
                    '<div class="bench-work-label">Work Done:</div>' +
                    '<div class="work-lines-wrap">' +
                        (workDoneText
                            ? '<div class="bench-work-text">' + escapeHtml(workDoneText) + '</div><div class="work-write-line"></div><div class="work-write-line"></div><div class="work-write-line"></div>'
                            : '<div class="work-write-line"></div><div class="work-write-line"></div><div class="work-write-line"></div><div class="work-write-line"></div>') +
                    '</div>' +
                '</div>' +
                '<table class="parts-table"><thead><tr><th>' + partColHeading + '</th><th class="sn">Serial Number</th><th class="qty">Qty</th><th class="num">' + costColHeading + '</th><th class="num">' + lineColHeading + '</th></tr></thead><tbody>' +
                    partsRowsHtml +
                '</tbody></table>' +
                chargesSummaryHtml +
            '</div>';

        const ackText = selectedDisclaimers.length > 0
            ? 'Customer authorizes service &amp; accepts disclaimers (' + selectedDisclaimers.map((d) => escapeHtml(d.title)).join(', ') + '); no responsibility for data loss or media left in drives.'
            : 'Customer authorizes repair service &amp; confirms backup responsibility; The Wizz Computers assumes no responsibility for data loss or media left in drives.';

        const sigs = (data && data.signatures) || {};
        const renderSigImg = (src, alt) =>
            src && String(src).startsWith('data:image/')
                ? '<img class="sig-img" src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '" />'
                : '';
        const customerSigContent = renderSigImg(sigs.customer, 'Customer Signature') ||
            (data && data.customerDroppedOffSigned
                ? '<span class="sig-physical-stamp">Dropped Off · Signed Tech Form</span>'
                : '');

        const signaturesHtml =
            '<div class="signatures cols-2">' +
                '<div class="sig-box"><div class="sig-line">' + customerSigContent + '</div><div class="sig-label">Customer Signature / Date</div></div>' +
                '<div class="sig-box"><div class="sig-line">' + renderSigImg(sigs.personnel, 'The Wizz Computers Personnel Signature') + '</div><div class="sig-label">The Wizz Computers Personnel</div></div>' +
            '</div>';

        const docBarTitleTech = isBuildTicket
            ? 'Build / Replacement Ticket (Tech Copy)'
            : 'Service / Repair Form (Tech Copy)';
        const docBarRightTech = (isBuildTicket ? 'BUILD · ' : '') +
            'PRIORITY: ' + escapeHtml(data.priority || 'Medium');

        return '<div class="ticket-half tech-half">' +
            '<div class="top-block">' +
                '<div class="header">' +
                    '<div class="logo">' +
                        '<img src="' + logoUrl + '" alt="The Wizz Computers Ltd" width="1771" height="888" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'flex\';" />' +
                        '<div class="logo-fallback" aria-hidden="true"><span class="logo-mark">W</span><div class="logo-wordmark"><strong>The Wizz Computers</strong><span>Service &amp; Transfers</span></div></div>' +
                    '</div>' +
                    '<div class="company-info"><h2>The Wizz Computers Ltd</h2><div class="company-meta">' + ticketIdBadge + '<span>Printed: ' + escapeHtml(timestamp) + '</span></div></div>' +
                '</div>' +
                '<div class="doc-bar"><span class="doc-bar-title">' + docBarTitleTech + '</span><span class="doc-bar-right">' + docBarRightTech + '</span></div>' +
                routeBarHtml +
                specGridHtml +
                benchBoxHtml +
            '</div>' +
            '<div class="bottom-block"><div class="ack-box"><strong>Agreement:</strong> ' + ackText + '</div>' + signaturesHtml + '</div>' +
        '</div>';
    }

    function buildCustomerHalfHTML(data, timestamp) {
        const transfer = isTransferActive(data);
        const fromBranch = normalizeBranchName(data.branch || '') || 'Not selected';
        const priceText = String(data.price || '').trim();
        const requestText = normalizeNotProvidedText(data.requestType || '') || 'Not specified';
        const selectedDisclaimers = getSelectedDisclaimers(data);
        const ticketIdBadge = data.ticketId ? '<span class="ticket-id-tag">' + escapeHtml(data.ticketId) + '</span>' : '';
        const logoUrl = resolveLogoUrl();

        const accessoriesText = normalizeNotProvidedText(data.accessories || '');
        const deviceVal = normalizeNotProvidedText(data.device || '');
        const deviceDisplay = accessoriesText
            ? (deviceVal || 'Device') + ' (' + accessoriesText + ')'
            : deviceVal;

        const invoiceText = normalizeNotProvidedText(data.invoice || '');
        const invoiceWarrantyVal = invoiceText
            ? invoiceText + ' · Warranty: ' + (data.warranty ? 'Yes' : 'No')
            : 'N/A · Warranty: ' + (data.warranty ? 'Yes' : 'No');

        const routeBarHtml =
            '<div class="route-bar">' +
                '<div class="route-stop"><span class="route-label">Branch</span><span class="route-val">' + escapeHtml(fromBranch) + '</span></div>' +
                '<div class="route-stop"><span class="route-label">Request Type</span><span class="route-val compact">' + escapeHtml(requestText) + '</span></div>' +
                '<div class="route-stop highlight"><span class="route-label">Price / Total</span><span class="route-val mono">' + escapeHtml(priceText || 'Not set') + '</span></div>' +
            '</div>';

        const specGridHtml =
            '<div class="spec-grid-3">' +
                renderSpecCell('Customer', data.customer || '', { emptyText: 'Not selected' }) +
                renderSpecCell('Contact Number', data.phone || '', { mono: true, emptyText: 'N/A' }) +
                renderSpecCell('Tech Assigned', data.techAssigned || '', { emptyText: 'Unassigned' }) +
                renderSpecCell('Device / Model', deviceDisplay) +
                renderSpecCell('Serial Number', data.serial || '', { mono: true, emptyText: 'N/A' }) +
                renderSpecCell('Invoice / Warranty', invoiceWarrantyVal, { mono: true }) +
                renderSpecCell('Subject', data.subject || '', { span: 2 }) +
                renderSpecCell('Category', data.category || '') +
            '</div>';

        const notesDesc = String(data.description || '').trim() || '—';
        const textScale = computeAutoscaleTextFactor(notesDesc, data.autoscale !== false);
        const notesFontPx = (10.2 * textScale).toFixed(1);

        const isBuildTicket = data && data.ticketCategory === 'build';
        const custFilledParts = sanitizeBuildParts(data && data.buildParts)
            .filter((p) => p.part.trim() || p.serial.trim() || p.qty.trim() || p.price.trim());
        const custDiagNum = parseMoneyNumber(data && data.diagnosticFee);
        const custSvcNum = parseMoneyNumber(data && data.serviceCharge);
        const custHasFees = (Number.isFinite(custDiagNum) && custDiagNum > 0) || (Number.isFinite(custSvcNum) && custSvcNum > 0);
        const custHasCharges = custFilledParts.length > 0 || custHasFees;

        let custPartsSum = 0;
        const custPartsRowsHtml = custFilledParts.map((p) => {
            const qtyDisplay = p.qty.trim() || '1';
            const priceNum = parseMoneyNumber(p.price);
            const extNum = computePartExtended(p.qty, p.price);
            const priceDisplay = Number.isFinite(priceNum) ? formatMoneyAmount(priceNum) : p.price;
            const extDisplay = Number.isFinite(extNum) ? formatMoneyAmount(extNum) : p.extended;
            if (Number.isFinite(extNum)) {
                custPartsSum += extNum;
            } else if (Number.isFinite(priceNum)) {
                custPartsSum += priceNum;
            }
            return '<tr><td>' + escapeHtml(p.part || 'Part') + '</td><td class="mono">' + escapeHtml(normalizeNotProvidedText(p.serial)) + '</td><td class="qty">' + escapeHtml(qtyDisplay) + '</td><td class="num">' + escapeHtml(priceDisplay) + '</td><td class="num">' + escapeHtml(extDisplay) + '</td></tr>';
        }).join('');

        const custDiagVal = Number.isFinite(custDiagNum) ? custDiagNum : 0;
        const custSvcVal = Number.isFinite(custSvcNum) ? custSvcNum : 0;
        const custPartColHeading = isBuildTicket ? 'Installed / Replaced Part' : 'Part Used';
        const custChargesRowHtml =
            '<tr><td colspan="5" class="customer-charges-cell">' +
                '<div class="customer-charges-grid">' +
                    '<div class="customer-charge-item"><span>Parts Total</span><strong>TT$ ' + formatMoneyAmount(custPartsSum) + '</strong></div>' +
                    '<div class="customer-charge-item"><span>Diagnostic Fee</span><strong>TT$ ' + formatMoneyAmount(custDiagVal) + '</strong></div>' +
                    '<div class="customer-charge-item"><span>Service Charge</span><strong>TT$ ' + formatMoneyAmount(custSvcVal) + '</strong></div>' +
                '</div>' +
            '</td></tr>';

        const custChargesTableHtml = custHasCharges
            ? '<table class="parts-table customer-parts-table">' +
                (custFilledParts.length
                    ? '<thead><tr><th>' + custPartColHeading + '</th><th class="sn">Serial Number</th><th class="qty">Qty</th><th class="num">Unit Cost (TT$)</th><th class="num">Line Total (TT$)</th></tr></thead>' +
                      '<tbody>' + custPartsRowsHtml + '</tbody>' +
                      '<tfoot>' + custChargesRowHtml + '</tfoot>'
                    : '<tbody>' + custChargesRowHtml + '</tbody>') +
              '</table>'
            : '';

        const notesHtml =
            '<div class="notes-box">' +
                '<div class="notes-label">' + (isBuildTicket ? 'Build / Replacement Notes' : 'Service Description &amp; Notes') + '</div>' +
                '<div class="notes-text" data-font-px="' + notesFontPx + '" style="font-size:' + notesFontPx + 'px;">' + escapeHtml(notesDesc) + '</div>' +
                custChargesTableHtml +
            '</div>';

        let disclaimerHtml = '';
        if (selectedDisclaimers.length > 0) {
            const colCls = selectedDisclaimers.length >= 3 ? 'cols-3' : selectedDisclaimers.length === 2 ? 'cols-2' : 'cols-1';
            const itemsHtml = selectedDisclaimers.map((d) =>
                '<div class="disclaimer-item"><div class="disclaimer-item-title">&#9745; ' + escapeHtml(d.title) + '</div><ul>' +
                d.points.map((pt) => '<li>' + escapeHtml(pt) + '</li>').join('') +
                '</ul></div>'
            ).join('');

            disclaimerHtml =
                '<div class="disclaimer-box">' +
                    '<div class="disclaimer-header"><strong>Repair Service Disclaimer &ndash; The Wizz Computers LTD:</strong> By authorizing repair services with The Wizz Computers LTD, I acknowledge and agree to the following terms:</div>' +
                    '<div class="disclaimer-grid ' + colCls + '">' + itemsHtml + '</div>' +
                '</div>';
        }

        const custDocTitle = isBuildTicket ? 'Build Ticket (Customer Copy)' : 'Customer Ticket (Customer Copy)';
        const custDocRight = isBuildTicket
            ? (transfer ? 'BUILD &amp; TRANSFER · CUSTOMER COPY' : 'BUILD · CUSTOMER COPY')
            : (transfer ? 'TRANSFER &amp; CUSTOMER COPY' : 'CUSTOMER COPY');

        return '<div class="ticket-half customer-half">' +
            '<div class="top-block">' +
                '<div class="header">' +
                    '<div class="logo">' +
                        '<img src="' + logoUrl + '" alt="The Wizz Computers Ltd" width="1771" height="888" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'flex\';" />' +
                        '<div class="logo-fallback" aria-hidden="true"><span class="logo-mark">W</span><div class="logo-wordmark"><strong>The Wizz Computers</strong><span>Service &amp; Transfers</span></div></div>' +
                    '</div>' +
                    '<div class="company-info"><h2>The Wizz Computers Ltd</h2><div class="company-meta">' + ticketIdBadge + '<span>Printed: ' + escapeHtml(timestamp) + '</span></div></div>' +
                '</div>' +
                '<div class="doc-bar"><span class="doc-bar-title">' + custDocTitle + '</span><span class="doc-bar-right">' + custDocRight + '</span></div>' +
                routeBarHtml +
                specGridHtml +
                notesHtml +
            '</div>' +
            '<div class="bottom-block">' + disclaimerHtml + '<div class="disposal-notice">Items not collected within 30 days would be disposed at owner&apos;s expense</div></div>' +
        '</div>';
    }

    const CUT_LINE_HTML = '<div class="cut-line" aria-hidden="true"><span class="cut-text">&#9986; CUT HERE &#9986;</span></div>';

    const PRINT_STYLES = `
          @page { size: letter portrait; margin: 0.2in; }
          * { box-sizing: border-box; }
          html, body { margin: 0; padding: 0; width: 100%; min-height: 100%; height: auto; font-family: Arial, Helvetica, sans-serif; color: #18181b; background: #fff; font-size: 9.5px; line-height: 1.22; }
          .page-wrapper { display: flex; flex-direction: column; justify-content: space-between; width: 100%; height: 10.48in; min-height: 10.48in; }
          .page-wrapper.single-copy { justify-content: flex-start; min-height: auto; height: auto; }
          @media screen {
            body { padding: 18px 20px 28px; background: #141418; }
            .tm-preview-bar {
              width: 8.1in;
              max-width: 100%;
              margin: 0 auto 14px;
              padding: 9px 14px;
              background: #1f1f25;
              color: #f4f4f5;
              border: 1px solid rgba(245, 196, 81, 0.38);
              border-radius: 10px;
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 12px;
              box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
            }
            .tm-preview-title { font-size: 12.5px; font-weight: 700; color: #fde68a; letter-spacing: 0.02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            .tm-preview-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
            .tm-preview-btn {
              appearance: none;
              cursor: pointer;
              border-radius: 6px;
              border: 1px solid rgba(255, 255, 255, 0.16);
              background: rgba(255, 255, 255, 0.08);
              color: #f4f4f5;
              font-size: 11.5px;
              font-weight: 600;
              padding: 6px 12px;
              transition: background 0.14s ease, filter 0.14s ease;
            }
            .tm-preview-btn:hover { background: rgba(255, 255, 255, 0.16); }
            .tm-preview-btn.primary {
              background: #f5c451;
              border-color: #f5c451;
              color: #141416;
            }
            .tm-preview-btn.primary:hover { filter: brightness(1.06); background: #f5c451; }
            .page-wrapper {
              width: 8.1in;
              max-width: 100%;
              height: 10.48in;
              min-height: 10.48in;
              margin: 0 auto;
              padding: 0.16in;
              background: #fff;
              box-shadow: 0 10px 36px rgba(0, 0, 0, 0.45);
              border-radius: 6px;
              overflow: hidden;
            }
            .stock-page-wrapper {
              width: 100%;
              max-width: 100%;
              height: 10.48in;
              min-height: 10.48in;
              margin: 0 auto;
              padding: 0.16in;
              background: #fff;
              box-shadow: 0 10px 36px rgba(0, 0, 0, 0.45);
              border-radius: 6px;
              overflow: hidden;
            }
          }
          .ticket-half { display: flex; flex-direction: column; justify-content: space-between; padding: 1px 0; }
          .ticket-half.tech-half { flex: 1.82 0 auto; min-height: 0; padding-bottom: 5px; }
          .tech-half .top-block { display: flex; flex-direction: column; flex: 1; min-height: 0; }
          .ticket-half.customer-half { flex: 1 0 auto; min-height: 0; padding-top: 5px; }
          .customer-half .top-block { display: flex; flex-direction: column; flex: 1; min-height: 0; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #18181b; padding-bottom: 4px; margin-bottom: 4px; }
          .logo { display: flex; align-items: center; }
          .logo img { height: 28px; width: auto; display: block; filter: grayscale(100%) contrast(120%); }
          .customer-half .logo img { height: 22px; }
          .logo-fallback { display: none; align-items: center; gap: 7px; }
          .logo-is-broken img { display: none !important; }
          .logo-is-broken .logo-fallback { display: flex !important; }
          #tm-page-ruler { position: fixed; left: -9999px; top: 0; width: 8.08in; height: 10.48in; visibility: hidden; pointer-events: none; }
          .logo-mark { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; background: #f4f4f5; color: #18181b; border: 1.5px solid #27272a; border-radius: 3px; font-family: 'Montserrat', Arial, sans-serif; font-weight: 800; font-size: 13px; }
          .logo-wordmark { display: flex; flex-direction: column; line-height: 1.05; }
          .logo-wordmark strong { font-size: 10.5px; font-weight: 800; text-transform: uppercase; color: #18181b; }
          .logo-wordmark span { font-size: 7px; text-transform: uppercase; color: #52525b; }
          .company-info { text-align: right; }
          .company-info h2 { margin: 0 0 1px 0; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: #3f3f46; }
          .company-meta { display: flex; align-items: center; justify-content: flex-end; gap: 7px; font-size: 7.8px; color: #71717a; }
          .ticket-id-tag { font-family: 'Courier New', Courier, monospace; font-weight: 900; font-size: 18px; line-height: 1.1; background: #18181b; color: #ffffff; border: 2px solid #18181b; border-radius: 4px; padding: 2px 9px; letter-spacing: 0.07em; }
          .customer-half .ticket-id-tag { font-size: 14.5px; padding: 1.5px 7px; }
          .doc-bar { display: flex; align-items: center; justify-content: space-between; background: #27272a; border-radius: 3px; padding: 3.5px 9px; margin-bottom: 4px; }
          .doc-bar-title { font-size: 9.2px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; color: #ffffff; }
          .doc-bar-right { font-size: 7.8px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #d4d4d8; }
          .route-bar { display: flex; align-items: stretch; border: 1px solid #a1a1aa; border-radius: 4px; overflow: hidden; background: #ffffff; margin-bottom: 4px; }
          .route-stop { flex: 1; padding: 4px 8px; display: flex; flex-direction: column; justify-content: center; min-width: 0; }
          .route-stop + .route-stop { border-left: 1px solid #d4d4d8; }
          .route-stop.highlight { background: #f4f4f5; border-left: 1.5px solid #52525b; text-align: right; flex: 0 0 auto; min-width: 102px; }
          .route-label { font-size: 6.4px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.11em; color: #71717a; }
          .route-val { font-size: 12px; font-weight: 800; color: #09090b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .route-val.compact { font-size: 10.5px; }
          .route-val.mono { font-family: 'Courier New', Courier, monospace; font-size: 11.8px; font-weight: 700; }
          .spec-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid #a1a1aa; border-left: 1px solid #a1a1aa; border-radius: 4px; overflow: hidden; margin-bottom: 4px; }
          .spec-cell { border-right: 1px solid #d4d4d8; border-bottom: 1px solid #d4d4d8; padding: 2.5px 7px; min-width: 0; }
          .spec-cell.span2 { grid-column: span 2; }
          .spec-label { font-size: 6.3px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #71717a; }
          .spec-val { font-size: 9.2px; font-weight: 600; color: #09090b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .spec-val.mono { font-family: 'Courier New', Courier, monospace; font-weight: 700; }
          .spec-val.muted { font-weight: 400; color: #71717a; font-style: italic; }
          .date-write-line { display: inline-block; width: 100%; max-width: 120px; border-bottom: 1.2px solid #27272a; height: 10px; }
          .bench-box { flex: 1; display: flex; flex-direction: column; justify-content: space-between; border: 1px solid #71717a; border-radius: 4px; padding: 5px 7px 4px; margin-bottom: 4px; background: #fff; min-height: 0; }
          .reported-section { padding-bottom: 6px; min-height: 52px; }
          .reported-label, .bench-work-label { font-size: 7.4px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: #18181b; margin-bottom: 2px; }
          .reported-text { font-size: 10.6px; font-weight: 600; line-height: 1.3; color: #09090b; white-space: pre-wrap; word-break: break-word; }
          .work-done-section { flex: 1; display: flex; flex-direction: column; border-top: 1px dashed #a1a1aa; padding-top: 4px; min-height: 0; }
          .bench-work-text { font-size: 9.2px; color: #18181b; padding: 1px 0 3px; border-bottom: 1px solid #d4d4d8; margin-bottom: 2px; }
          .work-lines-wrap { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; min-height: 46px; margin-bottom: 4px; }
          .work-write-line { min-height: 14px; flex: 1; border-bottom: 1px solid #d4d4d8; }
          .parts-table { width: 100%; border-collapse: collapse; margin-top: 4px; margin-bottom: 4px; border: 1px solid #a1a1aa; }
          .parts-table th { font-size: 6.7px; font-weight: 700; text-transform: uppercase; background: #e4e4e7; color: #18181b; border: 1px solid #a1a1aa; padding: 2px 5px; text-align: left; }
          .parts-table td { border: 1px solid #e4e4e7; height: 16.5px; padding: 1px 5px; font-size: 8px; }
          .parts-table th.qty, .parts-table td.qty { width: 6.5%; text-align: center; }
          .parts-table th.num, .parts-table td.num { width: 14.5%; text-align: right; white-space: nowrap; }
          .parts-table th.sn { width: 22%; }
          .bench-status-bar { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding-top: 2px; font-size: 8.4px; color: #18181b; }
          .bench-charges-bar { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #a1a1aa; border-radius: 3px; overflow: hidden; margin-top: 2px; background: #fafafa; }
          .bench-charge-item { display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 3px 6px; font-size: 7.4px; color: #27272a; border-right: 1px solid #d4d4d8; }
          .bench-charge-item:last-child { border-right: none; }
          .bench-charge-item span { text-transform: uppercase; font-size: 6.5px; font-weight: 700; color: #52525b; letter-spacing: 0.04em; }
          .bench-charge-item strong { font-family: 'Courier New', Courier, monospace; font-weight: 800; color: #09090b; white-space: nowrap; }
          .bench-charge-note { margin-top: 3px; padding: 2.5px 6px; border: 1px dashed #a1a1aa; border-radius: 3px; font-size: 7.4px; color: #27272a; background: #fafafa; line-height: 1.22; word-break: break-word; }
          .total-due-line { display: inline-block; min-width: 92px; border-bottom: 1.4px solid #18181b; height: 10px; }
          .total-due-filled { display: inline-block; min-width: 68px; font-family: 'Courier New', Courier, monospace; font-weight: 800; font-size: 9.5px; border-bottom: 1.4px solid #18181b; text-align: right; padding: 0 3px; }
          .parts-table td.mono { font-family: 'Courier New', Courier, monospace; font-weight: 600; }
          .notes-box { border: 1px solid #71717a; border-radius: 4px; padding: 4.5px 7px; margin-bottom: 4px; min-height: 34px; background: #fff; flex: 1; }
          .notes-label { font-size: 7.4px; font-weight: 800; text-transform: uppercase; color: #18181b; margin-bottom: 2px; }
          .notes-text { font-size: 10.2px; font-weight: 600; line-height: 1.28; color: #09090b; white-space: pre-wrap; word-break: break-word; }
          .customer-parts-table { margin-top: 4px; margin-bottom: 0; }
          .customer-parts-table th { padding: 1.5px 5px; font-size: 6.4px; }
          .customer-parts-table td { height: 14px; padding: 1px 5px; font-size: 7.7px; }
          .customer-parts-table td.customer-charges-cell { padding: 0; height: auto; border-top: 1px solid #a1a1aa; background: #fafafa; }
          .customer-charges-grid { display: grid; grid-template-columns: repeat(3, 1fr); }
          .customer-charge-item { display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 2.5px 6px; font-size: 7.3px; color: #27272a; border-right: 1px solid #d4d4d8; }
          .customer-charge-item:last-child { border-right: none; }
          .customer-charge-item span { text-transform: uppercase; font-size: 6.3px; font-weight: 700; color: #52525b; letter-spacing: 0.04em; }
          .customer-charge-item strong { font-family: 'Courier New', Courier, monospace; font-weight: 800; color: #09090b; white-space: nowrap; }
          .disclaimer-box { margin-top: 2px; padding: 4px 6px; border: 1px solid #d4d4d8; border-left: 3px solid #27272a; border-radius: 3px; font-size: 7px; line-height: 1.16; background: #fafafa; }
          .disclaimer-header { margin-bottom: 2px; color: #18181b; }
          .disclaimer-grid { display: grid; gap: 3px 8px; }
          .disclaimer-grid.cols-1 { grid-template-columns: 1fr; }
          .disclaimer-grid.cols-2 { grid-template-columns: 1fr 1fr; }
          .disclaimer-grid.cols-3 { grid-template-columns: 1fr 1fr 1fr; }
          .disclaimer-item-title { font-weight: bold; margin-bottom: 1px; color: #18181b; }
          .disclaimer-item ul { margin: 0 0 0 11px; padding: 0; color: #27272a; }
          .ack-box { margin-top: 1px; padding: 2.5px 6px; border: 1px solid #d4d4d8; border-left: 3px solid #27272a; border-radius: 3px; font-size: 7.2px; line-height: 1.18; background: #fafafa; color: #18181b; }
          .signatures { margin-top: 6px; display: grid; gap: 10px; }
          .signatures.cols-4 { grid-template-columns: repeat(4, 1fr); gap: 8px; }
          .signatures.cols-2 { grid-template-columns: repeat(2, 1fr); gap: 24px; }
          .sig-box { text-align: center; }
          .sig-line { position: relative; border-bottom: 1.4px solid #18181b; height: 28px; margin-bottom: 2.5px; }
          .sig-img { position: absolute; left: 50%; bottom: 1px; transform: translateX(-50%); max-width: 96%; max-height: 27px; width: auto; height: auto; object-fit: contain; pointer-events: none; }
          .sig-physical-stamp { position: absolute; left: 50%; bottom: 3px; transform: translateX(-50%); font-size: 7.4px; font-weight: 700; font-style: italic; color: #18181b; white-space: nowrap; letter-spacing: 0.02em; }
          .sig-label { font-size: 6.9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; color: #52525b; }
          .att-banner { margin-top: 6px; display: flex; align-items: stretch; border: 2px solid #18181b; border-radius: 4px; overflow: hidden; min-height: 54px; background: #fff; }
          .att-flag { background: #18181b; color: #ffffff; padding: 6px 18px; display: flex; align-items: center; justify-content: center; min-width: 92px; }
          .att-flag-main { font-size: 24px; font-weight: 800; letter-spacing: 0.1em; color: #ffffff; }
          .att-body { flex: 1; padding: 6px 16px; display: flex; align-items: center; min-width: 0; }
          .att-name { font-size: 20px; font-weight: 800; text-transform: uppercase; color: #18181b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .att-branch { border-left: 1.5px solid #18181b; background: #f4f4f5; padding: 6px 16px; display: flex; flex-direction: column; justify-content: center; text-align: right; min-width: 158px; }
          .att-branch-kicker { font-size: 7.5px; font-weight: 700; text-transform: uppercase; color: #52525b; }
          .att-branch-val { font-size: 15px; font-weight: 800; text-transform: uppercase; color: #18181b; }

          /* Classic Service / Repair Transfer Form (Scan_0005) + Vertical ATTN Edge (Scan_0006) */
          .transfer-tech-half { padding-bottom: 3px; }
          .transfer-tech-half.is-full-page { flex: 1 0 auto; height: 100%; padding-bottom: 0; }
          .page-wrapper.full-single-form { height: 10.48in; min-height: 10.48in; justify-content: flex-start; }
          .page-wrapper.full-single-form .ticket-half.tech-half { flex: 1 0 auto; height: 100%; padding-bottom: 0; }
          .transfer-sheet {
            display: flex;
            flex-direction: row;
            align-items: stretch;
            flex: 1;
            min-height: 0;
            background: #ffffff;
          }
          .transfer-form-main {
            flex: 1;
            min-width: 0;
            padding: 3px 6px 2px;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            gap: 3px;
            font-family: Georgia, 'Times New Roman', serif;
          }
          .is-full-page .transfer-form-main { padding: 8px 10px 6px; gap: 6px; }
          .tf-top-wrap, .tf-bottom-wrap { display: flex; flex-direction: column; gap: 2.5px; }
          .is-full-page .tf-top-wrap, .is-full-page .tf-bottom-wrap { gap: 5px; }
          .transfer-att-rail {
            flex: 0 0 56px;
            width: 56px;
            border-left: 1px dashed #d4d4d8;
            background: #ffffff;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 8px 2px;
            overflow: hidden;
          }
          .is-full-page .transfer-att-rail { flex: 0 0 78px; width: 78px; padding: 14px 4px; }
          .transfer-att-text {
            writing-mode: vertical-rl;
            text-orientation: mixed;
            font-family: 'Comic Sans MS', 'Segoe Print', 'Trebuchet MS', Arial, sans-serif;
            font-weight: 900;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: #dc2626;
            line-height: 1;
            white-space: nowrap;
            max-height: 100%;
            overflow: hidden;
            text-align: center;
          }
          .transfer-att-text.is-blank { color: #b91c1c; opacity: 0.55; }
          .tf-letterhead { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding-bottom: 1px; }
          .tf-brand-row { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
          .tf-brand-row .logo img { height: 27px; }
          .is-full-page .tf-brand-row .logo img { height: 34px; }
          .tf-estore { display: flex; flex-direction: column; align-items: center; font-family: Arial, Helvetica, sans-serif; font-size: 6.8px; line-height: 1.1; color: #18181b; }
          .tf-estore strong { font-size: 9.2px; font-weight: 800; letter-spacing: 0.01em; }
          .is-full-page .tf-estore { font-size: 8px; }
          .is-full-page .tf-estore strong { font-size: 11px; }
          .tf-dir-col { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-end; font-family: Arial, Helvetica, sans-serif; }
          .tf-dir-grid {
            width: 100%;
            display: grid;
            grid-template-columns: 1.48fr 1fr 0.72fr;
            gap: 0.5px 5px;
            font-size: 5.5px;
            line-height: 1.13;
            color: #18181b;
          }
          .is-full-page .tf-dir-grid { font-size: 6.6px; line-height: 1.2; gap: 1px 6px; }
          .tf-dir-web { width: 100%; font-size: 5.9px; color: #09090b; margin-top: 1px; text-align: center; }
          .is-full-page .tf-dir-web { font-size: 7px; }
          .tf-tagline {
            font-family: Georgia, 'Times New Roman', serif;
            background: repeating-linear-gradient(135deg, #9ca3af 0, #9ca3af 1px, #71717a 1px, #71717a 2.5px);
            color: #ffffff;
            font-size: 9px;
            font-weight: 900;
            letter-spacing: 0.05em;
            text-align: center;
            padding: 1.5px 6px;
            text-shadow: -0.8px -0.8px 0 #18181b, 0.8px -0.8px 0 #18181b, -0.8px 0.8px 0 #18181b, 0.8px 0.8px 0 #18181b;
            border-top: 1px solid #3f3f46;
            border-bottom: 1px solid #3f3f46;
          }
          .is-full-page .tf-tagline { font-size: 11.5px; padding: 2.5px 8px; }
          .tf-title-band { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding-top: 2px; }
          .tf-title-spacer { width: 72px; flex-shrink: 0; }
          .tf-title-center { flex: 1; text-align: center; }
          .tf-main-title { font-family: Georgia, 'Times New Roman', serif; font-size: 10.8px; font-weight: 700; text-decoration: underline; letter-spacing: 0.04em; color: #09090b; }
          .is-full-page .tf-main-title { font-size: 13.5px; }
          .tf-branch-grid {
            display: grid;
            grid-template-columns: repeat(2, auto);
            gap: 2px 12px;
            justify-items: end;
            font-family: Arial, Helvetica, sans-serif;
            font-size: 7.4px;
            font-weight: 700;
            color: #18181b;
            flex-shrink: 0;
          }
          .is-full-page .tf-branch-grid { font-size: 8.8px; gap: 3px 16px; }
          .tf-branch-opt { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
          .tf-branch-penal { grid-column: 1 / -1; justify-self: center; font-weight: 600; font-family: Georgia, 'Times New Roman', serif; }
          .tf-branch-extra { grid-column: 1 / -1; justify-self: end; }
          .t-cb {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 8.8px;
            height: 8.8px;
            border: 1px solid #18181b;
            background: #ffffff;
            color: #09090b;
            font-family: Arial, Helvetica, sans-serif;
            font-size: 7.5px;
            font-weight: 900;
            line-height: 1;
            flex-shrink: 0;
          }
          .is-full-page .t-cb { width: 10.5px; height: 10.5px; font-size: 8.8px; }
          .t-cb.checked { background: #18181b; color: #ffffff; }
          .tf-info-rows { display: flex; flex-direction: column; gap: 2.5px; font-size: 7.9px; color: #09090b; }
          .is-full-page .tf-info-rows { gap: 5px; font-size: 9.4px; }
          .tf-line-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
          .tf-fill-pair { display: flex; align-items: baseline; gap: 4px; min-width: 0; }
          .tf-fill-pair.grow-1 { flex: 1; }
          .tf-fill-pair.grow-2 { flex: 1.75; }
          .tf-lbl { font-weight: 400; white-space: nowrap; color: #09090b; font-size: 7.9px; }
          .is-full-page .tf-lbl { font-size: 9.4px; }
          .tf-fill {
            flex: 1;
            min-width: 24px;
            border-bottom: 1px solid #27272a;
            min-height: 10px;
            padding: 0 3px;
            font-family: Arial, Helvetica, sans-serif;
            font-size: 8.2px;
            color: #09090b;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .is-full-page .tf-fill { min-height: 12.5px; font-size: 9.6px; }
          .tf-fill.empty-no-rule { border-bottom-color: transparent; }
          .tf-fill.short { flex: 0 0 42px; min-width: 42px; }
          .tf-fill.bold { font-weight: 700; }
          .tf-fill.mono { font-family: 'Courier New', Courier, monospace; font-weight: 700; }
          .tf-check-pair { display: inline-flex; align-items: center; gap: 4px; font-size: 7.4px; font-weight: 600; white-space: nowrap; }
          .is-full-page .tf-check-pair { font-size: 8.8px; }
          .tf-reported-section { display: flex; flex-direction: column; gap: 1px; }
          .tf-reported-lbl { font-size: 7.9px; font-weight: 400; color: #09090b; }
          .is-full-page .tf-reported-lbl { font-size: 9.4px; }
          .tf-reported-ruled {
            min-height: 44px;
            line-height: 11px;
            background: repeating-linear-gradient(to bottom, transparent 0, transparent 10px, #3f3f46 10px, #3f3f46 11px);
            padding: 0 2px;
          }
          .is-full-page .tf-reported-ruled {
            min-height: 75px;
            line-height: 15px;
            background: repeating-linear-gradient(to bottom, transparent 0, transparent 14px, #3f3f46 14px, #3f3f46 15px);
          }
          .tf-reported-val {
            font-family: Arial, Helvetica, sans-serif;
            font-weight: 600;
            color: #09090b;
            line-height: 11px !important;
            white-space: pre-wrap;
            word-break: break-word;
          }
          .is-full-page .tf-reported-val { line-height: 15px !important; }
          .tf-checks-grid { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; font-size: 7.6px; color: #09090b; padding-top: 2px; }
          .is-full-page .tf-checks-grid { font-size: 9.2px; padding-top: 4px; }
          .tf-checks-left { flex: 1.12; display: flex; flex-direction: column; gap: 2px; }
          .is-full-page .tf-checks-left { gap: 4px; }
          .tf-chk-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
          .tf-chk-lbl { color: #09090b; }
          .tf-chk-yn { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
          .tf-checks-right { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
          .is-full-page .tf-checks-right { gap: 6px; }
          .tf-equip-section { display: flex; flex-direction: column; gap: 1.5px; padding-top: 1px; }
          .is-full-page .tf-equip-section { gap: 3px; padding-top: 2px; }
          .tf-equip-head-row { display: grid; grid-template-columns: 1.25fr 1fr; gap: 12px; align-items: end; margin-bottom: 1px; }
          .is-full-page .tf-equip-head-row { margin-bottom: 2px; }
          .tf-equip-head { font-size: 7.7px; color: #09090b; line-height: 1.15; }
          .is-full-page .tf-equip-head { font-size: 9.2px; }
          .tf-subhead { font-size: 7px; text-decoration: underline; font-weight: 700; color: #09090b; }
          .is-full-page .tf-subhead { font-size: 8.4px; }
          .tf-serial-head { font-size: 7px; font-weight: 700; text-decoration: underline; color: #09090b; line-height: 1.15; }
          .is-full-page .tf-serial-head { font-size: 8.4px; }
          .tf-equip-row { display: grid; grid-template-columns: 1.25fr 1fr; gap: 12px; align-items: center; }
          .tf-eq-left-cell { min-width: 0; display: flex; align-items: center; gap: 4px; font-size: 7.5px; line-height: 1.2; }
          .is-full-page .tf-eq-left-cell { font-size: 9px; line-height: 1.35; }
          .tf-eq-name { width: 72px; flex-shrink: 0; font-weight: 400; color: #09090b; }
          .is-full-page .tf-eq-name { width: 88px; }
          .tf-eq-line { flex: 1; min-width: 0; border-bottom: 1px solid #3f3f46; min-height: 9.5px; padding: 0 3px; font-family: Arial, Helvetica, sans-serif; font-size: 7.5px; font-weight: 700; color: #09090b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .is-full-page .tf-eq-line { min-height: 12px; font-size: 9px; }
          .tf-eq-right-cell { min-width: 0; display: flex; align-items: flex-end; }
          .tf-serial-line { width: 100%; min-width: 0; min-height: 9.5px; border-bottom: 1px solid #3f3f46; padding: 0 3px; font-size: 7.4px; }
          .is-full-page .tf-serial-line { min-height: 12px; font-size: 8.8px; }
          .tf-equip-tech-row { display: grid; grid-template-columns: 1.25fr 1fr; gap: 12px; align-items: flex-end; padding-top: 2px; }
          .is-full-page .tf-equip-tech-row { padding-top: 4px; }
          .tf-terms-box { padding: 1px 0; font-size: 6.4px; line-height: 1.18; color: #09090b; }
          .is-full-page .tf-terms-box { font-size: 8.1px; line-height: 1.28; padding: 3px 0; }
          .tf-terms-title { font-weight: 700; font-size: 6.8px; text-transform: uppercase; color: #09090b; margin-bottom: 1px; }
          .is-full-page .tf-terms-title { font-size: 8.5px; margin-bottom: 2px; }
          .tf-disclaimer-line { margin-top: 2px; padding-top: 1.5px; border-top: 1px dashed #a1a1aa; font-family: Arial, Helvetica, sans-serif; font-size: 6.3px; color: #18181b; }
          .is-full-page .tf-disclaimer-line { font-size: 7.6px; }
          .tf-sig-classic { display: flex; align-items: flex-end; gap: 14px; margin-top: 2px; }
          .is-full-page .tf-sig-classic { gap: 22px; margin-top: 6px; }
          .tf-sig-col { display: flex; flex-direction: column; }
          .tf-sig-col.left { flex: 1.1; }
          .tf-sig-col.mid { flex: 0.72; }
          .tf-sig-col.right { flex: 1.18; }
          .tf-sig-slot { position: relative; height: 18px; border-bottom: 1px solid #18181b; }
          .is-full-page .tf-sig-slot { height: 28px; }
          .tf-sig-slot .sig-img { max-height: 17px; }
          .is-full-page .tf-sig-slot .sig-img { max-height: 27px; }
          .tf-sig-caption { font-size: 6.7px; color: #09090b; padding-top: 1.5px; }
          .is-full-page .tf-sig-caption { font-size: 8.4px; padding-top: 2px; }
          .tf-work-section { display: flex; flex-direction: column; gap: 1px; }
          .tf-work-lbl { font-size: 7.7px; font-weight: 400; color: #09090b; }
          .is-full-page .tf-work-lbl { font-size: 9.4px; }
          .tf-work-ruled {
            min-height: 36px;
            line-height: 12px;
            background: repeating-linear-gradient(to bottom, transparent 0, transparent 11px, #3f3f46 11px, #3f3f46 12px);
            padding: 0 2px;
          }
          .is-full-page .tf-work-ruled {
            min-height: 75px;
            line-height: 15px;
            background: repeating-linear-gradient(to bottom, transparent 0, transparent 14px, #3f3f46 14px, #3f3f46 15px);
          }
          .tf-work-val { font-family: Arial, Helvetica, sans-serif; font-size: 8.2px; font-weight: 600; color: #09090b; line-height: 12px; white-space: pre-wrap; word-break: break-word; }
          .is-full-page .tf-work-val { font-size: 9.6px; line-height: 15px; }
          .tf-parts-table {
            width: 100%;
            border-collapse: separate;
            border-spacing: 8px 0;
            margin: 1px -8px 1px;
          }
          .tf-parts-table th {
            font-family: Georgia, 'Times New Roman', serif;
            font-size: 7px;
            font-weight: 700;
            color: #09090b;
            background: transparent;
            border: none;
            padding: 1px 2px 2px;
            text-align: left;
          }
          .is-full-page .tf-parts-table th { font-size: 8.6px; padding-bottom: 3px; }
          .tf-parts-table th.qty, .tf-parts-table td.qty { width: 7%; text-align: center; }
          .tf-parts-table th.num, .tf-parts-table td.num { width: 15%; text-align: right; }
          .tf-parts-table th.sn, .tf-parts-table td.sn { width: 22%; }
          .tf-parts-table td {
            border: none;
            border-bottom: 1px dashed #3f3f46;
            height: 11px;
            padding: 0 2px;
            font-family: Arial, Helvetica, sans-serif;
            font-size: 7.4px;
            color: #09090b;
            vertical-align: bottom;
          }
          .is-full-page .tf-parts-table td { height: 15px; font-size: 8.8px; }
          .tf-parts-table td.mono { font-family: 'Courier New', Courier, monospace; font-weight: 600; }
          .tf-status-row { display: flex; align-items: center; justify-content: space-between; font-size: 7.4px; color: #09090b; padding-top: 2px; }
          .is-full-page .tf-status-row { font-size: 9px; padding-top: 4px; }
          .tf-total-line { display: inline-block; min-width: 84px; border-bottom: 1px solid #18181b; height: 9px; }
          .tf-fee-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 10px; font-family: Arial, Helvetica, sans-serif; font-size: 6.7px; color: #27272a; background: #fafafa; border: 1px solid #d4d4d8; padding: 1.5px 5px; }
          .tf-fee-note { color: #52525b; font-style: italic; }
          .tf-complete-ack { font-size: 6.5px; color: #09090b; line-height: 1.18; margin-top: 1px; }
          .is-full-page .tf-complete-ack { font-size: 8.3px; margin-top: 3px; }
          .tf-disposal-line { text-align: center; font-size: 6.8px; font-weight: 700; letter-spacing: 0.04em; color: #09090b; padding-top: 2px; margin-top: 2px; }
          .is-full-page .tf-disposal-line { font-size: 8.6px; padding-top: 4px; }

          .disposal-notice { margin-top: 3px; text-align: center; font-size: 6.8px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #52525b; border-top: 1px dashed #a1a1aa; padding-top: 2px; }
          .cut-line { position: relative; border-top: 1.5px dashed #71717a; margin: 8px 0; text-align: center; height: 0; flex-shrink: 0; }
          .cut-text { position: relative; top: -6.5px; background: #fff; padding: 0 9px; font-size: 7.8px; font-weight: 700; letter-spacing: 0.14em; color: #52525b; }

          /* Multi-page Stock Build Sheet (Max 3 tickets per US Letter page, autofits to fill page) */
          .stock-page-section {
            width: 8.1in;
            max-width: 100%;
            margin: 0 auto;
            page-break-after: always;
            break-after: page;
          }
          .stock-page-section:last-child {
            page-break-after: auto;
            break-after: auto;
          }
          .stock-page-section + .stock-page-section {
            margin-top: 18px;
          }
          .stock-page-wrapper {
            width: 100%;
            height: 10.48in;
            min-height: 10.48in;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            gap: 0;
            box-sizing: border-box;
            position: relative;
          }
          .stock-page-wrapper + .stock-page-wrapper {
            margin-top: 18px;
          }
          .stock-page-screen-label {
            font-size: 8.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: #52525b;
            background: #f4f4f5;
            border: 1px dashed #a1a1aa;
            border-radius: 3px;
            padding: 3px 8px;
            margin-bottom: 5px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-shrink: 0;
          }
          .stock-ticket-slot {
            flex: 1 1 0;
            min-height: 0;
            border: 1.5px solid #18181b;
            border-radius: 5px;
            padding: 6px 8px;
            background: #ffffff;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            overflow: hidden;
            box-sizing: border-box;
            page-break-inside: avoid;
            break-inside: avoid;
          }
          .stock-slot-main {
            display: flex;
            flex-direction: column;
            flex: 1 1 auto;
            min-height: 0;
          }
          .stock-cut-line {
            position: relative;
            border-top: 1.5px dashed #71717a;
            margin: 6px 0;
            text-align: center;
            height: 0;
            flex-shrink: 0;
          }
          .stock-slot-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            border-bottom: 1.5px solid #18181b;
            padding-bottom: 3px;
            margin-bottom: 4px;
            flex-shrink: 0;
          }
          .stock-head-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
          .stock-head-left img { height: 20px; width: auto; filter: grayscale(100%) contrast(120%); }
          .stock-head-left .logo-mark { width: 18px; height: 18px; font-size: 10px; }
          .stock-source-pill {
            background: #18181b;
            color: #ffffff;
            font-size: 7.5px;
            font-weight: 800;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            padding: 2px 6px;
            border-radius: 3px;
            white-space: nowrap;
          }
          .stock-slot-title {
            font-size: 9.5px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: #18181b;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .stock-head-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
          .stock-meta-small { font-size: 7.3px; color: #52525b; text-align: right; line-height: 1.15; }
          .stock-id-tag {
            font-family: 'Courier New', Courier, monospace;
            font-weight: 900;
            font-size: 13.5px;
            line-height: 1.1;
            background: #18181b;
            color: #ffffff;
            border-radius: 4px;
            padding: 2px 7px;
            letter-spacing: 0.05em;
          }
          .stock-spec-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            border-top: 1px solid #a1a1aa;
            border-left: 1px solid #a1a1aa;
            border-radius: 3px;
            overflow: hidden;
            margin-bottom: 4px;
            flex-shrink: 0;
          }
          .stock-spec-grid .spec-cell { padding: 2px 6px; }
          .stock-parts-wrap {
            flex: 1 1 auto;
            min-height: 0;
            display: flex;
            flex-direction: column;
            margin-bottom: 4px;
          }
          .stock-parts-table {
            width: 100%;
            height: 100%;
            border-collapse: collapse;
            border: 1px solid #a1a1aa;
          }
          .stock-parts-table thead th {
            height: 18px;
            font-size: 6.5px;
            font-weight: 700;
            text-transform: uppercase;
            background: #e4e4e7;
            color: #18181b;
            border: 1px solid #a1a1aa;
            padding: 2px 5px;
            text-align: left;
          }
          .stock-parts-table tbody { height: 100%; }
          .stock-parts-table td {
            border: 1px solid #e4e4e7;
            height: 15px;
            padding: 2px 5px;
            font-size: 7.8px;
            color: #09090b;
            vertical-align: middle;
          }
          .stock-parts-table td.mono { font-family: 'Courier New', Courier, monospace; font-weight: 600; }
          .stock-parts-table th.qty, .stock-parts-table td.qty { width: 7%; text-align: center; }
          .stock-parts-table th.num, .stock-parts-table td.num { width: 12%; text-align: right; }
          .stock-parts-table th.sn { width: 28%; }
          .stock-serial-spec-cell {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          }
          .stock-serial-spec-text { min-width: 0; flex: 1; }
          .stock-barcode-spec-wrap {
            flex-shrink: 0;
            background: #ffffff;
            border: 1px solid #d4d4d8;
            border-radius: 2px;
            padding: 1px 2px;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .stock-barcode-spec-svg {
            display: block;
            height: 21px;
            width: auto;
            max-width: 175px;
          }
          .stock-part-serial-text { line-height: 1.15; word-break: break-all; }
          .stock-part-barcode-wrap {
            margin-top: 2px;
            background: #ffffff;
            display: inline-block;
            max-width: 100%;
          }
          .stock-part-barcode-svg {
            display: block;
            height: 14px;
            width: auto;
            max-width: 148px;
          }
          .stock-slot-foot {
            display: flex;
            align-items: flex-end;
            justify-content: space-between;
            gap: 10px;
            border-top: 1px dashed #a1a1aa;
            padding-top: 4px;
            font-size: 7.6px;
            color: #27272a;
            flex-shrink: 0;
          }
          .stock-notes-inline {
            flex: 1;
            min-width: 0;
            line-height: 1.25;
            max-height: 26px;
            overflow: hidden;
            word-break: break-word;
          }
          .stock-qc-box {
            display: flex;
            align-items: flex-end;
            gap: 10px;
            flex-shrink: 0;
          }
          .stock-qc-line {
            display: inline-block;
            width: 96px;
            border-bottom: 1.2px solid #18181b;
            text-align: center;
            font-size: 6.6px;
            color: #52525b;
            padding-top: 10px;
          }
          .stock-qc-line.stock-qc-date { width: 68px; }

          /* Adaptive scaling when a stock page has 1 or 2 tickets so it fills cleanly */
          .stock-page-wrapper.slot-count-1 .stock-ticket-slot { padding: 10px 12px; }
          .stock-page-wrapper.slot-count-1 .stock-head-left img { height: 26px; }
          .stock-page-wrapper.slot-count-1 .stock-slot-title { font-size: 11px; }
          .stock-page-wrapper.slot-count-1 .stock-id-tag { font-size: 16px; padding: 3px 9px; }
          .stock-page-wrapper.slot-count-1 .spec-cell { padding: 4px 8px; }
          .stock-page-wrapper.slot-count-1 .spec-val { font-size: 10.5px; }
          .stock-page-wrapper.slot-count-1 .stock-barcode-spec-svg { height: 28px; max-width: 225px; }
          .stock-page-wrapper.slot-count-1 .stock-part-barcode-svg { height: 20px; max-width: 175px; }
          .stock-page-wrapper.slot-count-1 .stock-parts-table thead th { font-size: 7.5px; height: 22px; padding: 3px 6px; }
          .stock-page-wrapper.slot-count-1 .stock-parts-table td { font-size: 9.2px; padding: 3px 6px; }
          .stock-page-wrapper.slot-count-1 .stock-notes-inline { font-size: 9px; max-height: 92px; }
          .stock-page-wrapper.slot-count-1 .stock-qc-line { width: 118px; font-size: 7.4px; padding-top: 18px; }

          .stock-page-wrapper.slot-count-2 .stock-ticket-slot { padding: 8px 10px; }
          .stock-page-wrapper.slot-count-2 .stock-head-left img { height: 23px; }
          .stock-page-wrapper.slot-count-2 .stock-slot-title { font-size: 10.2px; }
          .stock-page-wrapper.slot-count-2 .spec-cell { padding: 3px 7px; }
          .stock-page-wrapper.slot-count-2 .spec-val { font-size: 9.8px; }
          .stock-page-wrapper.slot-count-2 .stock-barcode-spec-svg { height: 24px; max-width: 200px; }
          .stock-page-wrapper.slot-count-2 .stock-part-barcode-svg { height: 17px; max-width: 162px; }
          .stock-page-wrapper.slot-count-2 .stock-parts-table thead th { font-size: 7px; height: 20px; }
          .stock-page-wrapper.slot-count-2 .stock-parts-table td { font-size: 8.5px; padding: 2px 6px; }
          .stock-page-wrapper.slot-count-2 .stock-notes-inline { font-size: 8.3px; max-height: 46px; }
          .stock-page-wrapper.slot-count-2 .stock-qc-line { width: 106px; padding-top: 14px; }

          html.tm-print-mode, html.tm-print-mode body { width: 8.08in !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
          html.tm-print-mode .stock-page-section { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
          html.tm-print-mode .stock-page-section + .stock-page-section { margin-top: 0 !important; }
          html.tm-print-mode .page-wrapper,
          html.tm-print-mode .stock-page-wrapper { width: 100% !important; max-width: none !important; height: 10.48in; min-height: 0; margin: 0 !important; padding: 0 !important; box-shadow: none !important; border-radius: 0 !important; overflow: visible; }
          html.tm-print-mode .page-wrapper.single-copy { height: auto; min-height: 0; }
          html.tm-print-mode .stock-page-screen-label,
          html.tm-print-mode .tm-preview-bar { display: none !important; }

          @media print {
            * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
            html, body, html.tm-print-mode, html.tm-print-mode body { width: 100% !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
            .stock-page-section { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
            .stock-page-section + .stock-page-section { margin-top: 0 !important; }
            .page-wrapper { width: 100% !important; max-width: none !important; height: 10.48in; min-height: 0; margin: 0 !important; padding: 0 !important; box-shadow: none !important; border-radius: 0 !important; overflow: visible; }
            .page-wrapper.single-copy { height: auto; min-height: 0; }
            .stock-page-wrapper { width: 100% !important; max-width: none !important; height: 10.48in; min-height: 0; margin: 0 !important; padding: 0 !important; box-shadow: none !important; border-radius: 0 !important; overflow: visible; }
            .stock-page-wrapper + .stock-page-wrapper { margin-top: 0 !important; }
            #tm-page-ruler, .stock-page-screen-label, .tm-preview-bar { display: none !important; }
            button { display: none !important; }
          }
    `;

    function wrapPrintableDocument(title, bodyHtml) {
        const previewBarHtml =
            '<div class="tm-preview-bar">' +
                '<span class="tm-preview-title">' + escapeHtml(title) + '</span>' +
                '<div class="tm-preview-actions">' +
                    '<button type="button" class="tm-preview-btn" data-tm-preview-act="close">Close</button>' +
                    '<button type="button" class="tm-preview-btn primary" data-tm-preview-act="print">Print / Save PDF</button>' +
                '</div>' +
            '</div>';

        return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' +
            escapeHtml(title) +
            '</title><style>' + PRINT_STYLES + '</style></head><body>' +
            '<div id="tm-page-ruler" aria-hidden="true"></div>' +
            previewBarHtml +
            bodyHtml +
            '</body></html>';
    }

    function detectPageStyleNonce() {
        try {
            const el = document.querySelector('style[nonce], link[rel="stylesheet"][nonce]');
            return el ? String(el.nonce || el.getAttribute('nonce') || '').trim() : '';
        } catch (_) {
            return '';
        }
    }

    function ensurePopupStylesApplied(win, cssBlocks) {
        if (!win || win.closed || !win.document) return;
        const doc = win.document;
        let activeRuleCount = 0;
        try {
            const ss = doc.styleSheets;
            for (let i = 0; i < (ss ? ss.length : 0); i++) {
                try { activeRuleCount += (ss[i].cssRules ? ss[i].cssRules.length : 0); } catch (_) {}
            }
        } catch (_) {}

        const ruler = doc.getElementById('tm-page-ruler');
        let rulerStyled = true;
        if (ruler && win.getComputedStyle) {
            try { rulerStyled = win.getComputedStyle(ruler).position === 'fixed'; } catch (_) {}
        }

        if (activeRuleCount > 0 && rulerStyled) return;
        if (!Array.isArray(cssBlocks) || !cssBlocks.length) return;

        const SheetCtor = typeof win.CSSStyleSheet === 'function'
            ? win.CSSStyleSheet
            : (typeof CSSStyleSheet === 'function' ? CSSStyleSheet : null);
        if (SheetCtor && 'adoptedStyleSheets' in doc) {
            const builtSheets = [];
            for (const rawCss of cssBlocks) {
                const css = String(rawCss || '').trim();
                if (!css) continue;
                try {
                    const sheet = new SheetCtor();
                    sheet.replaceSync(css);
                    builtSheets.push(sheet);
                } catch (_) {
                    try {
                        const fallbackCss = css.replace(/@page\s*\{[^}]*\}/gi, '');
                        const sheet = new SheetCtor();
                        sheet.replaceSync(fallbackCss);
                        builtSheets.push(sheet);
                    } catch (__) {}
                }
            }
            if (builtSheets.length) {
                try {
                    const prev = Array.isArray(doc.adoptedStyleSheets) ? doc.adoptedStyleSheets : [];
                    doc.adoptedStyleSheets = prev.concat(builtSheets);
                    return;
                } catch (_) {}
            }
        }

        try {
            const combined = cssBlocks.join('\n');
            const blobUrl = URL.createObjectURL(new Blob([combined], { type: 'text/css' }));
            const link = doc.createElement('link');
            link.rel = 'stylesheet';
            link.href = blobUrl;
            (doc.head || doc.documentElement).appendChild(link);
            setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} }, 15000);
        } catch (_) {}
    }

    function hydratePopupDomWithoutInlineAttrs(win) {
        if (!win || win.closed || !win.document) return;
        const doc = win.document;
        try {
            doc.querySelectorAll('[data-font-px]').forEach((el) => {
                const px = parseFloat(el.getAttribute('data-font-px') || '');
                if (Number.isFinite(px) && px > 0) el.style.fontSize = px + 'px';
            });
        } catch (_) {}
        try {
            doc.querySelectorAll('.logo img, .stock-head-left img').forEach((img) => {
                const markBroken = () => {
                    if (img.parentElement) img.parentElement.classList.add('logo-is-broken');
                };
                if (img.complete && img.naturalWidth === 0) markBroken();
                else img.addEventListener('error', markBroken, { once: true });
            });
        } catch (_) {}
    }

    function runPreviewDocumentFit(win, forcePrint) {
        if (!win || win.closed || !win.document) return;
        const doc = win.document;
        const isPrint = Boolean(forcePrint || (win.matchMedia && win.matchMedia('print').matches));
        const rootEl = doc.documentElement;
        if (rootEl) {
            if (forcePrint) rootEl.classList.add('tm-print-mode');
            else if (!isPrint) rootEl.classList.remove('tm-print-mode');
        }
        const ruler = doc.getElementById('tm-page-ruler');
        const rulerH = (ruler && ruler.offsetHeight) || 1006;
        const rulerW = (ruler && ruler.offsetWidth) || 775;
        const pages = doc.querySelectorAll('.page-wrapper, .stock-page-wrapper');
        for (let i = 0; i < pages.length; i++) {
            const page = pages[i];
            if (!page) continue;
            const isSingleCopy = page.classList.contains('single-copy');
            page.style.zoom = '';
            page.style.width = isPrint ? '100%' : '';
            page.style.maxWidth = isPrint ? 'none' : '';
            page.style.height = 'auto';
            page.style.minHeight = '0';
            page.style.maxHeight = 'none';
            page.style.overflow = 'visible';

            let availH = rulerH;
            let availW = rulerW;
            if (!isPrint) {
                const cs = win.getComputedStyle ? win.getComputedStyle(page) : null;
                const boxH = page.clientHeight || parseFloat(cs && cs.height) || rulerH;
                const boxW = page.clientWidth || parseFloat(cs && cs.width) || rulerW;
                availH = Math.max(200, boxH || rulerH);
                availW = Math.max(200, boxW || rulerW);
            }

            const naturalH = page.scrollHeight;
            const naturalW = page.scrollWidth;
            const scaleH = naturalH > availH ? (availH / naturalH) : 1;
            const scaleW = naturalW > availW ? (availW / naturalW) : 1;
            let scale = Math.min(scaleH, scaleW);

            if (scale < 0.996) {
                scale = Math.max(0.45, scale * 0.985);
                page.style.zoom = scale.toFixed(4);
                page.style.width = isPrint ? '100%' : '';
                page.style.height = 'auto';
                page.style.minHeight = '0';
                page.style.maxHeight = 'none';
                page.style.overflow = 'visible';
            } else {
                page.style.zoom = '';
                page.style.width = isPrint ? '100%' : '';
                page.style.maxWidth = isPrint ? 'none' : '';
                page.style.height = isSingleCopy ? 'auto' : (isPrint ? availH + 'px' : '');
                page.style.minHeight = '';
                page.style.maxHeight = '';
                page.style.overflow = '';
            }
        }
    }

    function waitForWindowImages(win, timeoutMs) {
        return new Promise((resolve) => {
            try {
                const doc = win && win.document;
                const imgs = doc ? Array.from(doc.images || []) : [];
                const pending = imgs.filter((img) => !img.complete);
                if (!pending.length) {
                    resolve();
                    return;
                }
                let done = false;
                let left = pending.length;
                const finish = () => {
                    if (done) return;
                    done = true;
                    resolve();
                };
                const onOne = () => {
                    left -= 1;
                    if (left <= 0) finish();
                };
                pending.forEach((img) => {
                    img.addEventListener('load', onOne, { once: true });
                    img.addEventListener('error', onOne, { once: true });
                });
                setTimeout(finish, typeof timeoutMs === 'number' ? timeoutMs : 600);
            } catch (_) {
                resolve();
            }
        });
    }

    function openPrintableWindow(htmlContent, opts = {}) {
        const win = window.open('', '_blank', opts.features || 'width=900,height=1050');
        if (!win) {
            if (opts.blockedMessage) {
                showNotice('Popup Blocked', opts.blockedMessage);
            }
            return null;
        }
        const cssBlocks = [];
        const styleNonce = detectPageStyleNonce();
        const preparedHtml = String(htmlContent || '').replace(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gi, (full, cssText) => {
            if (cssText) cssBlocks.push(cssText);
            return styleNonce
                ? '<style nonce="' + escapeHtml(styleNonce) + '">' + cssText + '</style>'
                : full;
        });
        try {
            win.document.open();
            win.document.write(preparedHtml);
            win.document.close();
        } catch (_) {
            return win;
        }

        ensurePopupStylesApplied(win, cssBlocks);
        hydratePopupDomWithoutInlineAttrs(win);

        const triggerFit = (forcePrint) => {
            try { runPreviewDocumentFit(win, forcePrint); } catch (_) {}
        };

        const closeBtn = win.document.querySelector('[data-tm-preview-act="close"]');
        if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                try { win.close(); } catch (_) {}
            });
        }

        const runWindowPrint = () => {
            triggerFit(true);
            try { win.focus(); } catch (_) {}
            setTimeout(() => {
                try {
                    win.print();
                } catch (_) {
                    try { win.document.execCommand('print', false, null); } catch (__) {}
                }
            }, 40);
        };

        const printBtn = win.document.querySelector('[data-tm-preview-act="print"]');
        if (printBtn) {
            printBtn.addEventListener('click', (e) => {
                e.preventDefault();
                runWindowPrint();
            });
        }

        triggerFit(false);
        win.addEventListener('load', () => triggerFit(false));
        win.addEventListener('resize', () => {
            if (!win.document || !win.document.documentElement.classList.contains('tm-print-mode')) {
                triggerFit(false);
            }
        });
        win.addEventListener('beforeprint', () => triggerFit(true));
        win.addEventListener('afterprint', () => triggerFit(false));
        if (win.matchMedia) {
            try {
                const mql = win.matchMedia('print');
                if (mql && typeof mql.addEventListener === 'function') {
                    mql.addEventListener('change', (e) => triggerFit(Boolean(e && e.matches)));
                }
            } catch (_) {}
        }

        if (opts.autoPrint) {
            waitForWindowImages(win, 650).then(() => {
                setTimeout(() => {
                    if (!win.closed) runWindowPrint();
                }, 120);
            });
        }
        return win;
    }

    function generatePrintableHTML(data) {
        if (data && data.ticketCategory === 'build' && data.buildSource === 'stock') {
            return generateStockSheetPrintableHTML([data]);
        }
        const timestamp = new Date().toLocaleString();
        const transfer = isTransferActive(data);
        const isBuild = data && data.ticketCategory === 'build';
        const noCustCopy = isCustomerCopyDisabled(data);
        const title = isBuild
            ? (transfer ? 'Build & Transfer Ticket' : 'Build / Replacement Ticket')
            : (transfer ? 'Service & Transfer Ticket' : 'Customer Service Ticket');
        const htmlContent = noCustCopy
            ? buildTechHalfHTML(data, timestamp)
            : (buildTechHalfHTML(data, timestamp) + CUT_LINE_HTML + buildCustomerHalfHTML(data, timestamp));
        const fullTitle = title + (data.ticketId ? ' - ' + data.ticketId : '') + (noCustCopy ? ' (Single Form)' : '');
        const wrapCls = noCustCopy ? 'page-wrapper full-single-form' : 'page-wrapper';
        return wrapPrintableDocument(fullTitle, '<div class="' + wrapCls + '">' + htmlContent + '</div>');
    }

    function buildStockBuildCardHTML(item, slotIndex, pageNum, totalPages, totalCount, timestamp, pageSlotCount = 3) {
        const d = createEmptyStockDraft(item);
        const logoUrl = resolveLogoUrl();
        const branchText = normalizeBranchName(d.branch || '') || 'Not selected';
        const techText = String(d.techAssigned || '').trim() || 'Unassigned';
        const buildType = String(d.buildType || STOCK_BUILD_TYPE_OPTIONS[0]);
        const priceText = String(d.price || '').trim();
        const filledParts = sanitizeBuildParts(d.buildParts).filter((p) => p.part.trim() || p.serial.trim() || p.qty.trim() || p.price.trim());
        const maxPartsForSlot = pageSlotCount === 1 ? 12 : pageSlotCount === 2 ? 7 : 4;
        const minRowsForSlot = pageSlotCount === 1 ? 8 : pageSlotCount === 2 ? 5 : 3;
        const visibleParts = filledParts.slice(0, maxPartsForSlot);
        const extraPartsCount = Math.max(0, filledParts.length - maxPartsForSlot);
        const rowSlots = Math.max(minRowsForSlot, visibleParts.length);

        const totals = computeBuildPartsTotals(filledParts);
        let rowsHtml = '';

        for (let r = 0; r < rowSlots; r++) {
            const p = visibleParts[r];
            if (p) {
                const qtyDisplay = p.qty.trim() || '1';
                const priceNum = parseMoneyNumber(p.price);
                const extNum = computePartExtended(p.qty, p.price);
                const priceDisplay = Number.isFinite(priceNum) ? priceNum.toFixed(2) : p.price;
                const extDisplay = Number.isFinite(extNum) ? extNum.toFixed(2) : p.extended;
                const cleanPartSerial = sanitizeCode128Text(p.serial || '');
                const partBarcodeHtml = cleanPartSerial
                    ? '<div class="stock-part-barcode-wrap">' + buildCode128Svg(cleanPartSerial, {
                        barHeight: pageSlotCount === 1 ? 20 : pageSlotCount === 2 ? 17 : 14,
                        quietModules: 6,
                        padTop: 1,
                        padBottom: 1,
                        showText: false,
                        className: 'stock-part-barcode-svg',
                    }) + '</div>'
                    : '';
                rowsHtml += '<tr><td>' + escapeHtml(p.part) + '</td><td class="mono"><div class="stock-part-serial-text">' + escapeHtml(normalizeNotProvidedText(p.serial)) + '</div>' + partBarcodeHtml + '</td><td class="qty">' + escapeHtml(qtyDisplay) + '</td><td class="num">' + escapeHtml(priceDisplay) + '</td><td class="num">' + escapeHtml(extDisplay) + '</td></tr>';
            } else {
                rowsHtml += '<tr><td></td><td></td><td class="qty"></td><td class="num"></td><td class="num"></td></tr>';
            }
        }
        const displayPrice = priceText || (!d.priceCustom && totals.hasAnyPrice ? 'TT$ ' + totals.actualSum.toFixed(2) : 'Stock / Internal');
        const notesRaw = String(d.description || '').trim();
        const extraSuffix = extraPartsCount > 0
            ? ' [+' + extraPartsCount + ' more part' + (extraPartsCount > 1 ? 's' : '') + ': ' +
              filledParts.slice(maxPartsForSlot).map((p) => p.part || p.serial).filter(Boolean).join(', ') + ']'
            : '';
        const notesLine = (notesRaw || '—') + extraSuffix;

        const cleanSystemSerial = sanitizeCode128Text(d.serial || '');
        const systemSerialSvg = cleanSystemSerial
            ? buildCode128Svg(cleanSystemSerial, {
                barHeight: pageSlotCount === 1 ? 28 : pageSlotCount === 2 ? 24 : 21,
                quietModules: 8,
                padTop: 2,
                padBottom: 2,
                showText: false,
                className: 'stock-barcode-spec-svg',
            })
            : '';
        const systemSerialCellHtml = systemSerialSvg
            ? '<div class="spec-cell span2 stock-serial-spec-cell">' +
                '<div class="stock-serial-spec-text">' +
                    '<div class="spec-label">System Serial / SKU</div>' +
                    '<div class="spec-val mono">' + escapeHtml(cleanSystemSerial) + '</div>' +
                '</div>' +
                '<div class="stock-barcode-spec-wrap">' + systemSerialSvg + '</div>' +
              '</div>'
            : renderSpecCell('System Serial / SKU', d.serial || '', { span: 2, mono: true, emptyText: 'N/A' });

        return '<div class="stock-ticket-slot">' +
            '<div class="stock-slot-main">' +
                '<div class="stock-slot-head">' +
                    '<div class="stock-head-left">' +
                        '<img src="' + logoUrl + '" alt="The Wizz Computers Ltd" width="1771" height="888" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'flex\';" />' +
                        '<div class="logo-fallback" aria-hidden="true"><span class="logo-mark">W</span></div>' +
                        '<span class="stock-source-pill">FROM STOCK</span>' +
                        '<span class="stock-slot-title">Stock Build / Parts Replacement</span>' +
                    '</div>' +
                    '<div class="stock-head-right">' +
                        '<div class="stock-meta-small"><div>Ticket ' + (slotIndex + 1) + ' of ' + totalCount + ' · P' + pageNum + '/' + totalPages + '</div><div>' + escapeHtml(timestamp) + '</div></div>' +
                        '<span class="stock-id-tag">' + escapeHtml(d.ticketId) + '</span>' +
                    '</div>' +
                '</div>' +
                '<div class="stock-spec-grid">' +
                    renderSpecCell('Branch', branchText) +
                    renderSpecCell('Built By / Tech', techText) +
                    renderSpecCell('Build Type', buildType) +
                    renderSpecCell('Value / Cost', displayPrice, { mono: true }) +
                    renderSpecCell('System / Chassis / Model', d.device || '', { span: 2, emptyText: 'Not specified' }) +
                    systemSerialCellHtml +
                '</div>' +
                '<div class="stock-parts-wrap">' +
                    '<table class="stock-parts-table"><thead><tr><th>Installed / Replaced Part (From Stock)</th><th class="sn">Serial / SKU</th><th class="qty">Qty</th><th class="num">Price ($)</th><th class="num">Extended ($)</th></tr></thead><tbody>' +
                        rowsHtml +
                    '</tbody></table>' +
                '</div>' +
            '</div>' +
            '<div class="stock-slot-foot">' +
                '<div class="stock-notes-inline"><strong>Notes:</strong> ' + escapeHtml(notesLine) + '</div>' +
                '<div class="stock-qc-box">' +
                    '<span class="stock-qc-line">Tech / QC Verified</span>' +
                    '<span class="stock-qc-line stock-qc-date">Stock Date</span>' +
                '</div>' +
            '</div>' +
        '</div>';
    }

    function generateStockSheetPrintableHTML(items) {
        const list = Array.isArray(items) && items.length ? items : [createEmptyStockDraft()];
        const pages = paginateStockTickets(list, STOCK_TICKETS_PER_PAGE);
        const timestamp = new Date().toLocaleString();
        const totalCount = list.length;
        const totalPages = pages.length;

        let globalIndex = 0;
        const pagesHtml = pages.map((pageItems, pIdx) => {
            const pageNum = pIdx + 1;
            const slotCount = pageItems.length;
            const cardsHtml = pageItems.map((item) => {
                const card = buildStockBuildCardHTML(item, globalIndex, pageNum, totalPages, totalCount, timestamp, slotCount);
                globalIndex += 1;
                return card;
            }).join('<div class="stock-cut-line" aria-hidden="true"><span class="cut-text">&#9986; CUT HERE &#9986;</span></div>');

            return '<div class="stock-page-section">' +
                '<div class="stock-page-screen-label"><span>Page ' + pageNum + ' of ' + totalPages + '</span><span>' + slotCount + ' / ' + STOCK_TICKETS_PER_PAGE + ' Stock Build Tickets on Sheet</span></div>' +
                '<div class="stock-page-wrapper slot-count-' + slotCount + '">' +
                    cardsHtml +
                '</div>' +
            '</div>';
        }).join('');

        const title = 'Stock Build Sheet (' + totalCount + ' ticket' + (totalCount === 1 ? '' : 's') + ' · ' + totalPages + ' page' + (totalPages === 1 ? '' : 's') + ')';
        return wrapPrintableDocument(title, pagesHtml);
    }

    function previewStockSheet(items) {
        const htmlContent = generateStockSheetPrintableHTML(items);
        openPrintableWindow(htmlContent, {
            features: 'width=920,height=1050',
            autoPrint: false,
            blockedMessage: 'Allow popups for crm.thewizzcomputers.com to preview stock sheets.',
        });
    }

    function printStockSheet(items) {
        const htmlContent = generateStockSheetPrintableHTML(items);
        openPrintableWindow(htmlContent, {
            features: 'width=860,height=720',
            autoPrint: true,
            blockedMessage: 'Allow popups for crm.thewizzcomputers.com to print stock sheets.',
        });
    }

    function exportStockSheetJson(items) {
        try {
            const list = Array.isArray(items) && items.length ? items : [createEmptyStockDraft()];
            const pages = paginateStockTickets(list, STOCK_TICKETS_PER_PAGE);
            const payload = {
                mode: 'build-stock-sheet',
                perPage: STOCK_TICKETS_PER_PAGE,
                totalTickets: list.length,
                totalPages: pages.length,
                pages,
                tickets: list,
                exportedAt: new Date().toISOString(),
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'wizz-stock-build-sheet-' + list.length + 't-' + pages.length + 'p.json';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            return true;
        } catch (_) {
            return false;
        }
    }

    function previewTicket(data) {
        const htmlContent = generatePrintableHTML(data);
        openPrintableWindow(htmlContent, {
            features: 'width=900,height=1050',
            autoPrint: false,
            blockedMessage: 'Allow popups for crm.thewizzcomputers.com to preview tickets.',
        });
    }

    function printTicket(data) {
        const htmlContent = generatePrintableHTML(data);
        openPrintableWindow(htmlContent, {
            features: 'width=840,height=680',
            autoPrint: true,
            blockedMessage: 'Allow popups for crm.thewizzcomputers.com to print tickets.',
        });
    }

    function exportTicketJson(data) {
        try {
            const payload = Object.assign({}, data, {
                transferActive: isTransferActive(data),
                exportedAt: new Date().toISOString(),
            });
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'wizz-ticket-' + (data.ticketId || 'export') + '.json';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            return true;
        } catch (_) {
            return false;
        }
    }

    // ============================================================ SECTION 6: Image Autoscaler, PNG Builder & Chat Sender
    const FORM_PAGE_W = 816;
    const FORM_PAGE_H = 1056;
    const FORM_PAGE_PAD = 24;

    function blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => resolve(String(fr.result || ''));
            fr.onerror = () => reject(new Error('Could not read image data'));
            fr.readAsDataURL(blob);
        });
    }

    async function fetchLogoDataUrl() {
        if (cachedLogoDataUrl) return cachedLogoDataUrl;
        if (cachedLogoFetchPromise) return cachedLogoFetchPromise;
        cachedLogoFetchPromise = (async () => {
            try {
                const resp = await fetch(BASE_LOGO_URL, { credentials: 'include' });
                if (!resp.ok) return '';
                const dataUrl = await blobToDataUrl(await resp.blob());
                if (dataUrl) cachedLogoDataUrl = dataUrl;
                return dataUrl;
            } catch (_) {
                return '';
            } finally {
                cachedLogoFetchPromise = null;
            }
        })();
        return cachedLogoFetchPromise;
    }

    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Could not decode image'));
            img.src = src;
        });
    }

    async function autoscaleImageFile(file, autoscaleEnabled, maxDim) {
        const dataUrl = await blobToDataUrl(file);
        const img = await loadImageElement(dataUrl);
        const origW = img.naturalWidth || img.width || 1;
        const origH = img.naturalHeight || img.height || 1;

        if (!autoscaleEnabled || (origW <= maxDim && origH <= maxDim)) {
            return {
                file,
                previewUrl: dataUrl,
                origW,
                origH,
                scaledW: origW,
                scaledH: origH,
                wasScaled: false,
            };
        }

        const ratio = Math.min(maxDim / origW, maxDim / origH);
        const scaledW = Math.max(1, Math.round(origW * ratio));
        const scaledH = Math.max(1, Math.round(origH * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = scaledW;
        canvas.height = scaledH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, scaledW, scaledH);

        const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const outExt = outType === 'image/png' ? 'png' : 'jpg';
        const quality = outType === 'image/jpeg' ? 0.86 : undefined;
        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image scale failed'))), outType, quality);
        });
        const baseName = String(file.name || 'photo').replace(/\.[^.]+$/, '');
        const scaledFile = new File([blob], baseName + '-scaled.' + outExt, { type: outType });
        const previewUrl = await blobToDataUrl(blob);

        return {
            file: scaledFile,
            previewUrl,
            origW,
            origH,
            scaledW,
            scaledH,
            wasScaled: true,
        };
    }

    function measureCaptureHeight(htmlMarkup, minHeight, maxHeight) {
        try {
            if (!document.body) return minHeight;
            const probe = document.createElement('div');
            probe.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + FORM_PAGE_W + 'px;visibility:hidden;pointer-events:none;z-index:-1;';
            probe.innerHTML = htmlMarkup;
            document.body.appendChild(probe);
            const rootEl = probe.querySelector('.form-capture-root') || probe;
            const h = Math.ceil(rootEl.scrollHeight || minHeight);
            probe.remove();
            return Math.max(minHeight, Math.min(maxHeight, h + 4));
        } catch (_) {
            return minHeight;
        }
    }

    async function buildFormImageBlob(data, presetKey) {
        const preset = AUTOSCALE_PRESETS[presetKey] || AUTOSCALE_PRESETS.autoscale;
        const timestamp = new Date().toLocaleString();
        const noCustCopy = isCustomerCopyDisabled(data);
        let inner = noCustCopy
            ? buildTechHalfHTML(data, timestamp)
            : (buildTechHalfHTML(data, timestamp) + CUT_LINE_HTML + buildCustomerHalfHTML(data, timestamp));

        const logoUrl = resolveLogoUrl();
        const logoData = await fetchLogoDataUrl();
        let extraCss = '';
        if (logoData) {
            inner = inner.split('src="' + logoUrl + '"').join('src="' + logoData + '"');
        } else {
            extraCss = '.logo img{display:none !important;} .logo-fallback{display:flex !important;}';
        }

        const wrapClass = noCustCopy ? 'page-wrapper full-single-form' : 'page-wrapper';
        const innerTargetH = FORM_PAGE_H - FORM_PAGE_PAD * 2;
        const measureMarkup =
            '<style>' + PRINT_STYLES + extraCss + '</style>' +
            '<div class="form-capture-root" style="width:' + FORM_PAGE_W + 'px;padding:' + FORM_PAGE_PAD + 'px;background:#fff;color:#18181b;font-family:Arial,Helvetica,sans-serif;font-size:9.5px;line-height:1.22;box-sizing:border-box;">' +
            '<div class="' + wrapClass + '" style="height:auto;min-height:' + innerTargetH + 'px;">' + inner + '</div></div>';
        const naturalH = measureCaptureHeight(measureMarkup, FORM_PAGE_H, 2400);
        const overflowZoom = naturalH > FORM_PAGE_H
            ? Math.max(0.74, Number(((FORM_PAGE_H - 6) / naturalH).toFixed(3)))
            : 1;
        const fitStyle = overflowZoom < 1 ? ('zoom:' + overflowZoom + ';') : '';

        const host = document.createElement('div');
        host.innerHTML =
            '<style>' + PRINT_STYLES + extraCss + '</style>' +
            '<div class="form-capture-root" style="width:' + FORM_PAGE_W + 'px;height:' + FORM_PAGE_H + 'px;padding:' + FORM_PAGE_PAD + 'px;background:#fff;color:#18181b;font-family:Arial,Helvetica,sans-serif;font-size:9.5px;line-height:1.22;box-sizing:border-box;overflow:hidden;">' +
            '<div class="' + wrapClass + '" style="height:' + (overflowZoom < 1 ? 'auto' : innerTargetH + 'px') + ';min-height:0;' + fitStyle + '">' + inner + '</div></div>';

        const xhtml = new XMLSerializer().serializeToString(host);
        const svg =
            '<svg xmlns="http://www.w3.org/2000/svg" width="' + FORM_PAGE_W + '" height="' + FORM_PAGE_H + '">' +
            '<foreignObject x="0" y="0" width="100%" height="100%">' + xhtml + '</foreignObject></svg>';
        const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

        const img = await loadImageElement(svgUrl);

        const outW = preset.widthOverride > 0
            ? Math.round(preset.widthOverride)
            : Math.round(FORM_PAGE_W * preset.formScale);
        const outH = Math.round(outW * (FORM_PAGE_H / FORM_PAGE_W));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        return new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/png');
        });
    }

    async function buildCustomerCopyBlob(data, presetKey) {
        const preset = AUTOSCALE_PRESETS[presetKey] || AUTOSCALE_PRESETS.autoscale;
        const timestamp = new Date().toLocaleString();
        let inner = buildCustomerHalfHTML(data, timestamp);

        const sigs = (data && data.signatures) || {};
        if (sigs.customer && String(sigs.customer).startsWith('data:image/')) {
            const sigBlock =
                '<div class="signatures cols-2" style="margin-top:6px;">' +
                    '<div class="sig-box"><div class="sig-line"><img class="sig-img" src="' + escapeHtml(sigs.customer) + '" alt="Customer Signature" /></div><div class="sig-label">Customer Signature / Accepted</div></div>' +
                    '<div class="sig-box"><div class="sig-line">' +
                        (sigs.personnel && String(sigs.personnel).startsWith('data:image/')
                            ? '<img class="sig-img" src="' + escapeHtml(sigs.personnel) + '" alt="The Wizz Computers Personnel" />'
                            : '') +
                    '</div><div class="sig-label">The Wizz Computers Personnel</div></div>' +
                '</div>';
            inner = inner.replace('<div class="disposal-notice">', sigBlock + '<div class="disposal-notice">');
        }

        const logoUrl = resolveLogoUrl();
        const logoData = await fetchLogoDataUrl();
        let extraCss = '';
        if (logoData) {
            inner = inner.split('src="' + logoUrl + '"').join('src="' + logoData + '"');
        } else {
            extraCss = '.logo img{display:none !important;} .logo-fallback{display:flex !important;}';
        }

        const measureMarkup =
            '<style>' + PRINT_STYLES + extraCss + '.ticket-half.customer-half{min-height:0;flex:0 0 auto;padding-top:0;}.notes-box{flex:0 0 auto;}</style>' +
            '<div class="form-capture-root" style="width:' + FORM_PAGE_W + 'px;padding:' + FORM_PAGE_PAD + 'px;background:#fff;color:#18181b;font-family:Arial,Helvetica,sans-serif;font-size:9.5px;line-height:1.22;box-sizing:border-box;">' +
            '<div class="page-wrapper single-copy" style="height:auto;min-height:0;">' + inner + '</div></div>';
        const custH = measureCaptureHeight(measureMarkup, 512, 1600);

        const host = document.createElement('div');
        host.innerHTML =
            '<style>' + PRINT_STYLES + extraCss + '.ticket-half.customer-half{min-height:0;flex:1;padding-top:0;}</style>' +
            '<div class="form-capture-root" style="width:' + FORM_PAGE_W + 'px;height:' + custH + 'px;padding:' + FORM_PAGE_PAD + 'px;background:#fff;color:#18181b;font-family:Arial,Helvetica,sans-serif;font-size:9.5px;line-height:1.22;box-sizing:border-box;overflow:hidden;">' +
            '<div class="page-wrapper single-copy" style="height:' + (custH - FORM_PAGE_PAD * 2) + 'px;min-height:0;">' + inner + '</div></div>';

        const xhtml = new XMLSerializer().serializeToString(host);
        const svg =
            '<svg xmlns="http://www.w3.org/2000/svg" width="' + FORM_PAGE_W + '" height="' + custH + '">' +
            '<foreignObject x="0" y="0" width="100%" height="100%">' + xhtml + '</foreignObject></svg>';
        const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        const img = await loadImageElement(svgUrl);

        const outW = preset.widthOverride > 0
            ? Math.round(preset.widthOverride)
            : Math.round(FORM_PAGE_W * preset.formScale);
        const outH = Math.round(outW * (custH / FORM_PAGE_W));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        return new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/png');
        });
    }

    async function buildStockSheetImageBlob(items, presetKey, pageIndex = 0) {
        const preset = AUTOSCALE_PRESETS[presetKey] || AUTOSCALE_PRESETS.autoscale;
        const list = Array.isArray(items) && items.length ? items : [createEmptyStockDraft()];
        const pages = paginateStockTickets(list, STOCK_TICKETS_PER_PAGE);
        const targetIdx = Math.min(Math.max(0, pageIndex), Math.max(0, pages.length - 1));
        const pageItems = pages[targetIdx] || list.slice(0, STOCK_TICKETS_PER_PAGE);
        const timestamp = new Date().toLocaleString();
        const globalOffset = targetIdx * STOCK_TICKETS_PER_PAGE;

        let inner = pageItems.map((item, idx) =>
            buildStockBuildCardHTML(item, globalOffset + idx, targetIdx + 1, pages.length, list.length, timestamp, pageItems.length)
        ).join('<div class="stock-cut-line" aria-hidden="true"><span class="cut-text">&#9986; CUT HERE &#9986;</span></div>');

        const logoUrl = resolveLogoUrl();
        const logoData = await fetchLogoDataUrl();
        let extraCss = '';
        if (logoData) {
            inner = inner.split('src="' + logoUrl + '"').join('src="' + logoData + '"');
        } else {
            extraCss = '.logo img,.stock-head-left img{display:none !important;} .logo-fallback{display:flex !important;}';
        }

        const host = document.createElement('div');
        host.innerHTML =
            '<style>' + PRINT_STYLES + extraCss + '</style>' +
            '<div class="form-capture-root" style="width:' + FORM_PAGE_W + 'px;height:' + FORM_PAGE_H + 'px;padding:' + FORM_PAGE_PAD + 'px;background:#fff;color:#18181b;font-family:Arial,Helvetica,sans-serif;font-size:9.5px;line-height:1.22;box-sizing:border-box;overflow:hidden;">' +
            '<div class="stock-page-wrapper slot-count-' + pageItems.length + '" style="height:' + (FORM_PAGE_H - FORM_PAGE_PAD * 2) + 'px;min-height:0;">' + inner + '</div></div>';

        const xhtml = new XMLSerializer().serializeToString(host);
        const svg =
            '<svg xmlns="http://www.w3.org/2000/svg" width="' + FORM_PAGE_W + '" height="' + FORM_PAGE_H + '">' +
            '<foreignObject x="0" y="0" width="100%" height="100%">' + xhtml + '</foreignObject></svg>';
        const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        const img = await loadImageElement(svgUrl);

        const outW = preset.widthOverride > 0
            ? Math.round(preset.widthOverride)
            : Math.round(FORM_PAGE_W * preset.formScale);
        const outH = Math.round(outW * (FORM_PAGE_H / FORM_PAGE_W));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        return new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/png');
        });
    }

    function buildDefaultEmailDraft(data) {
        const custName = String(data.customer || '').trim() || 'Valued Customer';
        const ticketId = String(data.ticketId || '').trim() || 'Service Ticket';
        const device = String(data.device || '').trim();
        const branch = normalizeBranchName(data.branch || '');
        const techName = String(data.techAssigned || '').trim();
        const selectedDisclaimers = getSelectedDisclaimers(data);
        const subject = 'The Wizz Computers Ltd · Service Form Copy (' + ticketId + ')';
        const lines = [
            'Hello ' + custName + ',',
            '',
            'Please find your copy of the service form for ticket ' + ticketId + (device ? ' (' + device + ')' : '') + '.',
            '',
            'Ticket Details:',
            '- Ticket ID: ' + ticketId,
            branch ? '- Branch: ' + branch : '',
            device ? '- Device: ' + device : '',
            data.price ? '- Est. Price / Total: ' + data.price : '',
            selectedDisclaimers.length ? '- Accepted Disclaimers: ' + selectedDisclaimers.map((d) => d.title).join(', ') : '',
            '',
            'Note: Items not collected within 30 days will be disposed of at the owner\u2019s expense.',
            '',
            'Regards,',
            techName && techName.toLowerCase() !== 'unassigned' ? techName : 'The Wizz Computers Team',
            'The Wizz Computers Ltd',
        ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));
        return { subject, body: lines.join('\n') };
    }

    async function copyPngBlobToClipboard(blob) {
        if (!blob || !navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem !== 'function') {
            return false;
        }
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            return true;
        } catch {
            return false;
        }
    }

    function downloadBlobFile(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    async function blobToBase64Raw(blob) {
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    async function buildEmlDraftBlob({ from, to, subject, body, attachmentBlob, filename }) {
        const b64Raw = await blobToBase64Raw(attachmentBlob);
        const b64Wrapped = (b64Raw.match(/.{1,76}/g) || [b64Raw]).join('\r\n');
        const boundary = '----=_WizzForm_' + Date.now().toString(36);
        const cleanSubj = String(subject || '').replace(/[\r\n]+/g, ' ');
        const cleanTo = String(to || '').replace(/[\r\n]+/g, ' ').trim();
        const cleanFrom = String(from || '').replace(/[\r\n]+/g, ' ').trim();
        const normalizedBody = String(body || '').replace(/\r?\n/g, '\r\n');

        const parts = [
            'X-Unsent: 1',
            cleanFrom ? 'From: ' + cleanFrom : '',
            cleanTo ? 'To: ' + cleanTo : '',
            'Subject: ' + cleanSubj,
            'MIME-Version: 1.0',
            'Content-Type: multipart/mixed; boundary="' + boundary + '"',
            '',
            '--' + boundary,
            'Content-Type: text/plain; charset="utf-8"',
            'Content-Transfer-Encoding: 8bit',
            '',
            normalizedBody,
            '',
            '--' + boundary,
            'Content-Type: image/png; name="' + filename + '"',
            'Content-Disposition: attachment; filename="' + filename + '"',
            'Content-Transfer-Encoding: base64',
            '',
            b64Wrapped,
            '--' + boundary + '--',
            '',
        ].filter((line, idx) => line !== '' || idx > 4);

        return new Blob([parts.join('\r\n')], { type: 'message/rfc822' });
    }

    function findReplyFileInput(dialog, ticketId) {
        const inputs = findInDialog(dialog, 'input[type="file"][data-images-input]');
        if (!inputs.length) return null;
        const pubTech = inputs.filter((i) => /technician-public$/i.test(i.getAttribute('data-images-input') || ''));
        const pool = pubTech.length ? pubTech : inputs;
        const byId = ticketId
            ? pool.find((i) => (i.getAttribute('data-images-input') || '').startsWith(String(ticketId).replace(/^#/, '')))
            : null;
        return byId || pool[0];
    }

    function setNativeValue(el, value) {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    const CHAT_SEND_DELAY_MS = 5000;

    function buildChatSignedMessage(data, hasForm, photoCount) {
        const name = String(data.customer || '').trim() || 'Customer';
        const selected = getSelectedDisclaimers(data);
        const photoSuffix = photoCount > 0 ? ' + ' + photoCount + ' attached photo' + (photoCount > 1 ? 's' : '') : '';
        const hasDigitalSig = Boolean(data && data.signatures && data.signatures.customer);
        const droppedOffSigned = Boolean(data && data.customerDroppedOffSigned);
        if (!hasDigitalSig && droppedOffSigned) {
            if (selected.length === 0) {
                return name + ' dropped off and signed the tech form' + photoSuffix;
            }
            const head = name + ' dropped off, signed the tech form, and accepted the disclaimer' + (selected.length > 1 ? 's' : '') + ' provided on the physical copy' + photoSuffix;
            const lines = selected.map((d) => '\u2611 ' + d.title);
            return head + '\n' + lines.join('\n');
        }
        if (!hasForm && photoCount > 0) {
            return photoCount === 1
                ? 'Attached image for customer ' + name
                : 'Attached ' + photoCount + ' images for customer ' + name;
        }
        if (selected.length === 0) {
            return name + " signed and here's the form" + photoSuffix;
        }
        const head = name + ' signed and accepted the disclaimer' + (selected.length > 1 ? 's' : '') + ' provided on the form/physical copy' + photoSuffix;
        const lines = selected.map((d) => '\u2611 ' + d.title);
        return head + '\n' + lines.join('\n');
    }

    async function sendAttachmentsToCrmChat(data, options) {
        const opts = options || {};
        const signal = opts.signal;
        const onTick = opts.onTick;
        const extraFiles = Array.isArray(opts.extraFiles) ? opts.extraFiles : [];
        const hasDigitalSig = Boolean(data && data.signatures && data.signatures.customer);
        const droppedOffSigned = Boolean(data && data.customerDroppedOffSigned);
        const includeForm = hasDigitalSig;

        if (!hasDigitalSig && droppedOffSigned && extraFiles.length === 0) {
            throw new Error('Attach at least 1 image (e.g. photo of the signed tech form) before sending');
        }
        if (!includeForm && extraFiles.length === 0) {
            throw new Error('Capture customer signature, or check "Customer dropped off and signed tech form" with an attached image, or add at least 1 image first');
        }

        const dialog = getTicketDialog();
        const fileInput = findReplyFileInput(dialog, data.ticketId);
        if (!fileInput) throw new Error('Reply image picker not found in ticket');

        const form = fileInput.closest('form');
        if (!form) throw new Error('Reply form not found');
        const sendBtn = form.querySelector('button[type="submit"][data-qol-label="Send reply"]') ||
            form.querySelector('button[type="submit"].qol-action') ||
            form.querySelector('button[type="submit"]');
        if (!sendBtn) throw new Error('Send reply button not found');
        const findTextarea = () =>
            form.querySelector('#reply-text') ||
            form.querySelector('textarea[name="reply"]') ||
            document.getElementById('reply-text') ||
            form.querySelector('textarea');

        const dt = new DataTransfer();
        if (includeForm) {
            const presetKey = opts.autoscaleEnabled ? (opts.autoscalePreset || 'autoscale') : 'standard';
            const blob = await buildFormImageBlob(data, presetKey);
            const safeId = String(data.ticketId || 'ticket').replace(/[^\w-]/g, '');
            const fileSuffix = '-signed.png';
            const formFile = new File([blob], 'ticket-' + safeId + fileSuffix, { type: 'image/png' });
            dt.items.add(formFile);
        }

        for (const imgFile of extraFiles) {
            dt.items.add(imgFile);
        }

        if (signal && signal.aborted) {
            throw new DOMException('Cancelled by user', 'AbortError');
        }

        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));

        const customMessage = typeof opts.messageOverride === 'string' && opts.messageOverride.trim().length > 0
            ? opts.messageOverride
            : '';
        const message = customMessage || buildChatSignedMessage(data, includeForm, extraFiles.length);
        const writeMessage = () => {
            const ta = findTextarea();
            if (ta && ta.value !== message) setNativeValue(ta, message);
            return ta;
        };
        if (!writeMessage()) throw new Error('Reply text box (#reply-text) not found');

        const totalSecs = Math.max(1, Math.round(CHAT_SEND_DELAY_MS / 1000));
        for (let left = totalSecs; left > 0; left--) {
            if (signal && signal.aborted) {
                // Clear staged files & draft on cancel
                try {
                    fileInput.value = '';
                    fileInput.files = new DataTransfer().files;
                    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
                } catch (_) {}
                throw new DOMException('Cancelled by user', 'AbortError');
            }
            if (typeof onTick === 'function') onTick(left);
            await new Promise((resolve, reject) => {
                const timer = setTimeout(resolve, 1000);
                if (signal) {
                    signal.addEventListener('abort', () => {
                        clearTimeout(timer);
                        reject(new DOMException('Cancelled by user', 'AbortError'));
                    }, { once: true });
                }
            });
        }

        if (signal && signal.aborted) {
            throw new DOMException('Cancelled by user', 'AbortError');
        }

        writeMessage();
        if (!sendBtn.isConnected) throw new Error('Send reply button disappeared (ticket closed?)');
        sendBtn.click();
        return { message, fileCount: dt.files.length };
    }

    // ============================================================ SECTION 7: Floating Popover Shell, Notices & Base CSS
    const shadowSheetCache = typeof Map === 'function' ? new Map() : null;
    function attachShadowCss(shadow, cssText) {
        if (!shadow) return;
        const css = String(cssText || '');
        let adoptedOk = false;
        if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
            try {
                let sheet = shadowSheetCache ? shadowSheetCache.get(css) : null;
                if (!sheet) {
                    sheet = new CSSStyleSheet();
                    sheet.replaceSync(css);
                    if (shadowSheetCache) shadowSheetCache.set(css, sheet);
                }
                shadow.adoptedStyleSheets = [sheet];
                adoptedOk = true;
            } catch (_) {
                adoptedOk = false;
            }
        }
        if (!adoptedOk) {
            const style = document.createElement('style');
            style.textContent = css;
            shadow.appendChild(style);
        }
    }

    function applyFloatingWrapperStyles(wrapper, positionStyles) {
        if (!wrapper) return;
        const styles = Object.assign({
            position: 'fixed',
            margin: '0',
            padding: '0',
            border: 'none',
            background: 'transparent',
            'z-index': '2147483647',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            overflow: 'visible',
            'pointer-events': 'auto',
        }, positionStyles || {});
        for (const [prop, val] of Object.entries(styles)) {
            wrapper.style.setProperty(prop, String(val), 'important');
        }
    }

    function makeFloatingWrapper(id, positionStyles) {
        const wrapper = document.createElement('div');
        wrapper.id = id;
        applyFloatingWrapperStyles(wrapper, positionStyles);
        return wrapper;
    }

    function currentContainer() {
        const openDialogs = document.querySelectorAll('dialog[open]');
        return openDialogs.length ? openDialogs[openDialogs.length - 1] : document.body;
    }

    function makePopoverWrapper(id, positionStyles) {
        const wrapper = document.createElement('div');
        wrapper.id = id;
        wrapper.setAttribute('popover', 'manual');
        applyFloatingWrapperStyles(wrapper, positionStyles);
        return wrapper;
    }

    function openPopover(wrapper, force) {
        const container = currentContainer();
        if (!container) return;
        const reparented = wrapper.parentElement !== container;
        if (reparented) container.appendChild(wrapper);
        const isOpen = typeof wrapper.matches === 'function' && wrapper.matches(':popover-open');
        if (!force && isOpen && !reparented) return;
        if (typeof wrapper.showPopover === 'function') {
            try {
                if (isOpen) wrapper.hidePopover();
                wrapper.showPopover();
            } catch (_) {}
        }
    }

    function closePopoverWrapper(wrapper) {
        if (!wrapper) return;
        if (typeof wrapper.hidePopover === 'function') {
            try { if (wrapper.matches(':popover-open')) wrapper.hidePopover(); } catch (_) {}
        }
        wrapper.remove();
    }

    const BASE_CSS = `
        :host {
            all: initial;
            display: block;
            font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
            line-height: 1.4;
            text-align: left;
            letter-spacing: normal;
        }
        * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
        .box {
            position: relative;
            background-color: var(--th-bg, #17171a);
            background-image: var(--th-grad-img, none);
            background-size: 100% 100%;
            background-position: 0 0;
            background-repeat: no-repeat;
            background-attachment: scroll;
            backdrop-filter: var(--th-backdrop-blur, none);
            -webkit-backdrop-filter: var(--th-backdrop-blur, none);
            color: var(--th-text, #f4f4f5);
            border: var(--th-border-w, 1px) solid var(--th-border, rgba(245, 196, 81, 0.36));
            border-radius: var(--th-radius, 12px);
            box-shadow: var(--th-shadow, 0 20px 50px rgba(0, 0, 0, 0.65));
            animation: tm-in 0.16s cubic-bezier(0.16, 1, 0.3, 1);
            overflow: hidden;
        }
        .box[data-has-border-grad="1"] {
            border-color: transparent;
        }
        .box[data-has-border-grad="1"]::before {
            content: "";
            position: absolute;
            inset: 0;
            padding: var(--th-border-w, 1px);
            border-radius: inherit;
            background: var(--th-border-grad, none);
            -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            -webkit-mask-composite: xor;
            mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            mask-composite: exclude;
            pointer-events: none;
            z-index: 40;
        }
        @keyframes tm-in {
            from { opacity: 0; transform: translateY(-6px) scale(0.985); }
            to { opacity: 1; transform: translateY(0) scale(1); }
        }
        button {
            appearance: none;
            cursor: pointer;
            font: inherit;
            font-size: 12px;
            font-weight: 500;
            border-radius: var(--th-btn-radius, 7px);
            border: 1px solid var(--th-line, rgba(255, 255, 255, 0.14));
            background: var(--th-hover, rgba(255, 255, 255, 0.06));
            color: var(--th-text, #f4f4f5);
            padding: 6px 12px;
            transition: background 0.14s ease, border-color 0.14s ease, filter 0.14s ease;
            white-space: nowrap;
        }
        button:hover:not(:disabled) {
            background: var(--th-hover, rgba(255, 255, 255, 0.12));
            border-color: var(--th-border, rgba(255, 255, 255, 0.24));
        }
        button:disabled { opacity: 0.5; cursor: not-allowed; }
        button.primary {
            background: var(--th-accent, #f5c451);
            color: var(--th-accent-fg, #141416);
            border-color: var(--th-accent, #f5c451);
            font-weight: 600;
        }
        button.primary:hover:not(:disabled) {
            filter: brightness(1.06);
            background: var(--th-accent, #f5c451);
            border-color: var(--th-accent, #f5c451);
        }
        button.danger {
            background: #dc2626;
            color: #ffffff;
            border-color: #b91c1c;
            font-weight: 600;
        }
        button.danger:hover:not(:disabled) {
            background: #ef4444;
            border-color: #dc2626;
        }
        ::-webkit-scrollbar { width: 6px; height: 6px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: var(--th-border, rgba(255, 255, 255, 0.16)); border-radius: 999px; }
        /* ================= UI POLISH (layout/motion only, no new colors) ================= */
        .box { max-height: calc(100dvh - 24px); will-change: transform, opacity; }
        .box :where(button, input, select, textarea, summary):focus-visible { outline: 2px solid var(--th-accent); outline-offset: 1px; }
        .box button { min-height: 28px; font-weight: 600; letter-spacing: 0.01em; transition: background 0.14s ease, border-color 0.14s ease, filter 0.14s ease, transform 0.08s ease, box-shadow 0.14s ease; }
        .box button:active:not(:disabled) { transform: translateY(1px) scale(0.98); }
        .box button.primary:hover:not(:disabled) { box-shadow: 0 2px 10px var(--th-accent-soft); }
        .box button:disabled { filter: saturate(0.6); }
        .box .scroll-body, .box .modal-body, .box .img-list { scrollbar-gutter: stable; overscroll-behavior: contain; scroll-behavior: smooth; }
        ::-webkit-scrollbar-thumb:hover { background: var(--th-accent-border); }
        .box .mini-bar { padding: 10px 12px; gap: 12px; }
        .box .mini-info { gap: 8px; border-radius: calc(var(--th-btn-radius, 7px) + 1px); transition: background 0.14s ease; }
        .box .mini-title { letter-spacing: 0.01em; }
        .box .mini-actions { gap: 6px; }
        .box .cat-switcher-wrap { padding: 10px 14px; gap: 8px; }
        .box .cat-btn, .box .build-source-btn { transition: background 0.16s ease, color 0.16s ease, border-color 0.16s ease; }
        .box .cat-btn:hover:not(.active), .box .build-source-btn:hover:not(.active) { background: var(--th-hover); color: var(--th-text); }
        .box .ticket-summary-strip { padding: 9px 14px; }
        .box .summary-customer { font-size: 13px; }
        .box .summary-tag { border-radius: 999px; padding: 3px 9px; }
        .box .fields { gap: 10px 12px; padding: 12px 14px 10px; }
        .box .field-group-label { display: flex; align-items: center; gap: 7px; padding: 8px 0 4px; margin-top: 2px; }
        .box .field-group-label::before { content: ""; width: 3px; height: 11px; border-radius: 2px; background: var(--th-accent); }
        .box .field-group-label:first-child { padding-top: 0; margin-top: 0; }
        .box .field-row { gap: 4px; }
        .box .field-row > label, .box .field-label-row > label { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.05em; }
        .box .field-row input[type="text"], .box .field-row select, .box .panel-select, .box .email-field input, .box .email-field select { min-height: 32px; }
        .box .field-row textarea { min-height: 62px; }
        .box .field-row input:hover, .box .field-row select:hover, .box .field-row textarea:hover { border-color: var(--th-border); }
        .box .section-divider { margin-top: 8px; padding-top: 11px; }
        .box .switch-row { min-height: 38px; }
        .box .panel-card, .box .stock-section-card, .box .stock-queue-card, .box .autoscale-launcher-card, .box .auto-card { border-radius: calc(var(--th-btn-radius, 7px) + 3px); }
        .box .panel-card { margin: 8px 14px; padding: 12px; gap: 10px; }
        .box .panel-head { padding-bottom: 6px; border-bottom: 1px solid var(--th-line); }
        .box .panel-title { letter-spacing: 0.01em; }
        .box .autoscale-launcher-card { margin: 8px 14px; padding: 10px 12px; }
        .no-cust-toggle-bar {
            display: flex; align-items: center; justify-content: space-between; gap: 10px;
            padding: 6px 14px; border-top: 1px solid var(--th-line);
            background: var(--th-surface-alt, rgba(0, 0, 0, 0.14));
            cursor: pointer; user-select: none; font-size: 11px;
        }
        .no-cust-toggle-bar[hidden] { display: none; }
        .no-cust-toggle-bar:hover { background: var(--th-hover, rgba(255, 255, 255, 0.05)); }
        .no-cust-toggle-left { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
        .no-cust-toggle-bar input[type="checkbox"] { margin: 0; accent-color: var(--th-accent, #f5c451); cursor: pointer; flex-shrink: 0; }
        .no-cust-toggle-title { font-weight: 600; color: var(--th-text, #f4f4f5); }
        .no-cust-toggle-sub { font-family: ui-monospace, Menlo, monospace; font-size: 10px; color: var(--th-muted, #a1a1aa); white-space: nowrap; }
        .no-cust-toggle-bar.is-disabled { background: rgba(239, 68, 68, 0.1); border-top-color: rgba(248, 113, 113, 0.35); }
        .no-cust-toggle-bar.is-disabled .no-cust-toggle-title { color: #fca5a5; }
        .no-cust-toggle-bar.is-disabled .no-cust-toggle-sub { color: #fecaca; font-weight: 600; }
        .box .note { padding: 8px 14px 4px; border-top: none; }
        .box .print-disclaimer-hint { margin: 6px 14px; padding: 8px 11px; }
        .box .ownership-warn { border-radius: calc(var(--th-btn-radius, 7px) + 2px); }
        .box .sig-slot-card { padding: 8px 10px; transition: border-color 0.15s ease, background 0.15s ease; }
        .box .sig-slot-card:hover { border-color: var(--th-accent-border); }
        .box .send-bar { margin-top: 4px; }
        .box .send-bar button[data-sig-act="chat"] { min-height: 34px; }
        .box .parts-editor-wrap { gap: 6px; }
        .box .parts-editor-row { padding: 2px; border-radius: 7px; transition: background 0.12s ease; }
        .box .parts-editor-row:hover, .box .parts-editor-row:focus-within { background: var(--th-hover); }
        .box .parts-editor-row input { min-height: 28px; }
        .box .parts-totals-bar { padding-top: 8px; }
        .equip-editor-card {
            display: flex; flex-direction: column; gap: 5px;
            padding: 8px 9px; border-radius: var(--th-btn-radius, 7px);
            border: 1px solid var(--th-line); background: var(--th-surface, #202025);
        }
        .equip-editor-top {
            display: flex; align-items: center; justify-content: space-between; gap: 8px;
            padding-bottom: 5px; border-bottom: 1px solid var(--th-line);
        }
        .equip-editor-title { font-size: 11px; font-weight: 700; color: var(--th-text); text-transform: uppercase; letter-spacing: 0.04em; }
        .equip-editor-head {
            display: grid;
            grid-template-columns: 20px 88px 1fr 1fr 22px;
            gap: 5px;
            align-items: center;
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            color: var(--th-muted);
            padding: 0 2px;
        }
        .equip-editor-wrap { display: flex; flex-direction: column; gap: 4px; }
        .equip-editor-row {
            display: grid;
            grid-template-columns: 20px 88px 1fr 1fr 22px;
            gap: 5px;
            align-items: center;
            padding: 2px;
            border-radius: 7px;
            transition: background 0.12s ease;
        }
        .equip-editor-row:hover, .equip-editor-row:focus-within { background: var(--th-hover); }
        .equip-editor-row.is-checked { background: var(--th-accent-soft, rgba(245, 196, 81, 0.1)); }
        .equip-check {
            width: 15px; height: 15px; margin: 0 auto; accent-color: var(--th-accent, #f5c451); cursor: pointer;
        }
        .equip-editor-row select,
        .equip-editor-row input[type="text"] {
            width: 100%; min-width: 0; min-height: 28px;
            background: var(--th-surface, #1b1b20); color: var(--th-text, #f4f4f5);
            border: 1px solid var(--th-line, rgba(255,255,255,0.12));
            border-radius: 6px; padding: 4px 6px; font: inherit; font-size: 11.5px;
            box-sizing: border-box;
        }
        .equip-editor-row select { padding: 4px 4px; font-weight: 600; }
        .equip-editor-row select:focus,
        .equip-editor-row input[type="text"]:focus {
            outline: none; border-color: var(--th-accent);
            box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18));
        }
        .equip-serial-wrap { display: flex; align-items: center; gap: 3px; min-width: 0; }
        .equip-serial-wrap input[type="text"] { flex: 1; min-width: 0; font-family: ui-monospace, Menlo, monospace; font-size: 11px; }
        .equip-serial-wrap .scan-barcode-btn { width: 22px; height: 24px; min-height: 24px; padding: 0; }
        .equip-remove-btn {
            width: 22px; min-height: 24px; padding: 3px 0; font-size: 11px;
            color: var(--th-muted); line-height: 1; text-align: center;
        }
        .equip-remove-btn:hover {
            background: rgba(239, 68, 68, 0.16); border-color: rgba(248, 113, 113, 0.55); color: #fca5a5;
        }
        .box .stock-page-group { padding: 8px 9px; gap: 6px; }
        .box .stock-slot-item { padding: 7px 9px; }
        .box .stock-slot-btns button { min-height: 24px; }
        .box .foot { padding: 11px 14px; gap: 8px; box-shadow: 0 -6px 14px -10px rgba(0, 0, 0, 0.55); }
        .box .foot button { min-height: 32px; }
        .box .modal-overlay { animation: tm-fade 0.14s ease-out; }
        .box .modal-card { animation: tm-pop 0.18s cubic-bezier(0.16, 1, 0.3, 1); }
        .box .modal-head { padding: 12px 14px; }
        .box .modal-foot { padding: 11px 14px; }
        .box .modal-body { padding: 12px 14px; gap: 10px; }
        @keyframes tm-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes tm-pop { from { opacity: 0; transform: translateY(6px) scale(0.97); } to { opacity: 1; transform: none; } }
        .box .auto-head { padding: 10px 13px; }
        .box .auto-body { gap: 12px; }
        .box .img-item { transition: border-color 0.14s ease; }
        .box .img-item:hover { border-color: var(--th-accent-border); }
        .box .img-thumb-btn { width: 46px; height: 46px; transition: transform 0.14s ease, border-color 0.14s ease; }
        .box .img-thumb-btn:hover { transform: scale(1.06); }
        .box .img-dropzone { padding: 14px; }
        .box .notice-actions { margin-top: 10px; }
        .box .msg { line-height: 1.5; }
        .box .build-edge-handle { width: 28px; }
        .box .build-edge-handle:active { background: var(--th-accent-soft); }
        @media (pointer: coarse) {
            .box button { min-height: 36px; }
            .box .field-row input[type="text"], .box .field-row select { min-height: 38px; }
        }
        @media (max-width: 600px) {
            .box .fields, .box .stock-form-grid, .box .email-form-grid, .box .sig-slots-grid, .box .sig-view-grid { grid-template-columns: 1fr; }
            .box .field-row.full, .box .field-group-label, .box .section-divider, .box .transfer-desc { grid-column: auto; }
        }
        @media (prefers-reduced-motion: reduce) {
            .box, .box *, .box *::before { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
        }
    `;

    // Quick Notice (stackable so multiple warnings never overwrite each other)
    let noticeStackHost = null;
    const activeNotices = new Map();

    function ensureNoticeHost() {
        if (noticeStackHost && noticeStackHost.wrapper && noticeStackHost.wrapper.isConnected && noticeStackHost.stackEl) {
            openPopover(noticeStackHost.wrapper, false);
            return noticeStackHost;
        }
        const wrapper = makePopoverWrapper('tm-notice-wrapper', { bottom: '20px', right: '20px' });
        const shadow = wrapper.attachShadow({ mode: 'open' });
        const noticeCss = BASE_CSS + `
            .notice-stack {
                display: flex;
                flex-direction: column;
                align-items: flex-end;
                gap: 8px;
                max-width: calc(100vw - 24px);
            }
            .box { width: 332px; max-width: calc(100vw - 24px); padding: 13px 15px; font-size: 13px; line-height: 1.45; }
            .box.is-warn {
                border-color: rgba(245, 158, 11, 0.72);
                box-shadow: 0 18px 42px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(245, 158, 11, 0.22);
            }
            .head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 4px; }
            .title { font-weight: 700; font-size: 13px; color: var(--th-accent-text, #f5c451); }
            .box.is-warn .title { color: #fbbf24; }
            .close { border: none; background: transparent; color: var(--th-muted, #a1a1aa); font-size: 16px; line-height: 1; padding: 2px 5px; border-radius: 5px; }
            .msg { white-space: pre-wrap; word-break: break-word; color: var(--th-text, #e4e4e7); font-size: 12.5px; opacity: 0.94; }
            .notice-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-top: 9px; }
            .notice-actions button { padding: 4px 10px; font-size: 11.5px; }
            .bar { margin-top: 10px; height: 2px; border-radius: 999px; background: var(--th-line, rgba(255,255,255,0.1)); overflow: hidden; }
            .fill { height: 100%; background: var(--th-accent, #f5c451); width: 100%; transform-origin: left; animation: tm-shrink var(--notice-ms, ${NOTICE_MS}ms) linear forwards; }
            .box.is-warn .fill { background: #f59e0b; }
            @keyframes tm-shrink { from { transform: scaleX(1); } to { transform: scaleX(0); } }
        `;
        const stackEl = document.createElement('div');
        stackEl.className = 'notice-stack';
        attachShadowCss(shadow, noticeCss);
        shadow.appendChild(stackEl);
        openPopover(wrapper, true);
        noticeStackHost = { wrapper, shadow, stackEl };
        return noticeStackHost;
    }

    function closeNotice(targetKey) {
        if (targetKey) {
            const entry = activeNotices.get(targetKey);
            if (!entry) return;
            clearTimeout(entry.timer);
            themedBoxes.delete(entry.box);
            entry.box.remove();
            activeNotices.delete(targetKey);
            if (activeNotices.size === 0 && noticeStackHost) {
                closePopoverWrapper(noticeStackHost.wrapper);
                noticeStackHost = null;
            }
            return;
        }
        Array.from(activeNotices.keys()).forEach((k) => closeNotice(k));
        if (noticeStackHost) {
            closePopoverWrapper(noticeStackHost.wrapper);
            noticeStackHost = null;
        }
    }

    function showNotice(title, message, options) {
        const opts = options || {};
        const key = opts.tag ? String(opts.tag) : ('notice-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
        const durationMs = Number.isFinite(Number(opts.durationMs)) && Number(opts.durationMs) > 0 ? Number(opts.durationMs) : NOTICE_MS;
        if (opts.tag && activeNotices.has(key)) {
            closeNotice(key);
        }
        while (activeNotices.size >= 4) {
            const oldestKey = activeNotices.keys().next().value;
            if (!oldestKey) break;
            closeNotice(oldestKey);
        }

        const host = ensureNoticeHost();
        const box = document.createElement('div');
        box.className = 'box' + (opts.variant === 'warn' ? ' is-warn' : '');
        box.style.setProperty('--notice-ms', durationMs + 'ms');
        box.innerHTML =
            '<div class="head"><span class="title"></span><button type="button" class="close" aria-label="Close">&times;</button></div>' +
            '<div class="msg"></div>' +
            (opts.actionLabel && typeof opts.onAction === 'function'
                ? '<div class="notice-actions"><button type="button" class="primary notice-act-btn"></button></div>'
                : '') +
            '<div class="bar"><div class="fill"></div></div>';
        box.querySelector('.title').textContent = title;
        box.querySelector('.msg').textContent = message;
        box.querySelector('.close').addEventListener('click', () => closeNotice(key));
        const actBtn = box.querySelector('.notice-act-btn');
        if (actBtn && typeof opts.onAction === 'function') {
            actBtn.textContent = String(opts.actionLabel);
            actBtn.addEventListener('click', () => {
                try { opts.onAction(); } catch (_) {}
                closeNotice(key);
            });
        }

        themedBoxes.add(box);
        applyThemeToBox(box);
        host.stackEl.appendChild(box);
        openPopover(host.wrapper, false);
        const timer = setTimeout(() => closeNotice(key), durationMs);
        activeNotices.set(key, { box, timer });
    }

    // Compact Update Changelog Toast (only appears on new @version or via Tools -> What's New)
    let changelogWrapper = null;
    let changelogAutoChecked = false;

    function parseUpdateLog(rawText) {
        const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
        const entries = [];
        let current = null;
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            const headingMatch = line.match(/^(?:\[?v?(\d+(?:\.\d+)+)\]?)(?:\s*[-:—|]\s*(.+))?$/i);
            if (headingMatch && !/^[-*•]/.test(line)) {
                current = {
                    version: headingMatch[1],
                    title: (headingMatch[2] || '').trim(),
                    items: [],
                };
                entries.push(current);
                continue;
            }
            const cleanedItem = line.replace(/^[-*•]\s+/, '').trim();
            if (!cleanedItem) continue;
            if (!current) {
                current = { version: '', title: 'Latest Update', items: [] };
                entries.push(current);
            }
            current.items.push(cleanedItem);
        }
        return entries;
    }

    function getCurrentScriptVersion() {
        try {
            if (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.version) {
                const ver = String(GM_info.script.version).trim();
                if (ver) return ver;
            }
        } catch (_) {}
        const entries = parseUpdateLog(UPDATE_LOG);
        if (entries.length && entries[0].version) return entries[0].version;
        return '4.27';
    }

    function markChangelogSeen(version) {
        try {
            localStorage.setItem(CHANGELOG_SEEN_KEY, String(version || getCurrentScriptVersion()));
        } catch (_) {}
    }

    function closeUpdateChangelog(markSeen) {
        if (markSeen) markChangelogSeen(getCurrentScriptVersion());
        if (!changelogWrapper) return;
        const box = changelogWrapper.shadowRoot ? changelogWrapper.shadowRoot.querySelector('.box') : null;
        if (box) themedBoxes.delete(box);
        closePopoverWrapper(changelogWrapper);
        changelogWrapper = null;
    }

    function showUpdateChangelog(options) {
        const opts = options || {};
        const currentVer = getCurrentScriptVersion();
        const entries = parseUpdateLog(UPDATE_LOG);
        if (!entries.length) return;

        const latest = entries[0];
        const older = entries.slice(1);
        const displayVer = latest.version || currentVer;

        if (changelogWrapper && changelogWrapper.isConnected) {
            closeUpdateChangelog(false);
        }

        const wrapper = makePopoverWrapper('tm-changelog-wrapper', { bottom: '16px', left: '16px' });
        const shadow = wrapper.attachShadow({ mode: 'open' });
        const css = BASE_CSS + `
            .box {
                width: 326px;
                max-width: calc(100vw - 24px);
                padding: 11px 13px;
                font-size: 12px;
                line-height: 1.42;
            }
            .box.is-minimized {
                width: auto;
                min-width: 204px;
                padding: 7px 11px;
            }
            .cl-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            .cl-head-left {
                display: flex;
                align-items: center;
                gap: 7px;
                min-width: 0;
            }
            .cl-ver {
                display: inline-flex;
                align-items: center;
                padding: 1px 6px;
                border-radius: 5px;
                font-family: ui-monospace, Menlo, monospace;
                font-size: 10.5px;
                font-weight: 700;
                background: var(--th-accent-soft, rgba(245, 196, 81, 0.16));
                color: var(--th-accent-text, #f5c451);
                border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.36));
                flex-shrink: 0;
            }
            .cl-title {
                font-weight: 700;
                font-size: 12.5px;
                color: var(--th-text, #f4f4f5);
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .cl-head-btns {
                display: inline-flex;
                align-items: center;
                gap: 2px;
                flex-shrink: 0;
            }
            .cl-icon-btn {
                border: none;
                background: transparent;
                color: var(--th-muted, #a1a1aa);
                min-height: 22px;
                height: 22px;
                width: 22px;
                padding: 0;
                font-size: 14px;
                line-height: 1;
                border-radius: 5px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
            }
            .cl-icon-btn:hover {
                background: var(--th-hover, rgba(255, 255, 255, 0.1));
                color: var(--th-text, #f4f4f5);
            }
            .cl-body {
                margin-top: 8px;
                max-height: 196px;
                overflow-y: auto;
                padding-right: 3px;
            }
            .box.is-minimized .cl-body,
            .box.is-minimized .cl-foot {
                display: none;
            }
            .cl-sub {
                font-size: 11px;
                font-weight: 600;
                color: var(--th-accent-text, #f5c451);
                margin-bottom: 5px;
            }
            .cl-list {
                margin: 0;
                padding-left: 15px;
                display: flex;
                flex-direction: column;
                gap: 4px;
                color: var(--th-text, #e4e4e7);
                font-size: 11.5px;
            }
            .cl-list li {
                opacity: 0.94;
                word-break: break-word;
            }
            .cl-older {
                margin-top: 9px;
                padding-top: 8px;
                border-top: 1px solid var(--th-line, rgba(255, 255, 255, 0.1));
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .cl-older[hidden] {
                display: none;
            }
            .cl-older-block {
                display: flex;
                flex-direction: column;
                gap: 3px;
            }
            .cl-older-head {
                font-size: 10.5px;
                font-weight: 700;
                color: var(--th-muted, #a1a1aa);
                font-family: ui-monospace, Menlo, monospace;
            }
            .cl-foot {
                margin-top: 9px;
                padding-top: 8px;
                border-top: 1px solid var(--th-line, rgba(255, 255, 255, 0.1));
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            .cl-foot button {
                min-height: 25px;
                padding: 3px 10px;
                font-size: 11px;
            }
            .cl-hist-btn {
                border-color: transparent;
                background: transparent;
                color: var(--th-muted, #a1a1aa);
                padding-left: 4px;
                padding-right: 6px;
            }
            .cl-hist-btn:hover {
                color: var(--th-text, #f4f4f5);
                border-color: transparent;
            }
        `;
        attachShadowCss(shadow, css);

        const box = document.createElement('div');
        box.className = 'box';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-label', 'Wizz Ticket Helper Update Changelog');

        const latestItemsHtml = latest.items.length
            ? '<ul class="cl-list">' + latest.items.map((item) => '<li>' + escapeHtml(item) + '</li>').join('') + '</ul>'
            : '<div class="cl-sub">Updated to v' + escapeHtml(displayVer) + '</div>';

        const olderHtml = older.length
            ? '<div class="cl-older" hidden>' +
                older.map((entry) => (
                    '<div class="cl-older-block">' +
                        '<div class="cl-older-head">v' + escapeHtml(entry.version || 'Prev') + (entry.title ? ' · ' + escapeHtml(entry.title) : '') + '</div>' +
                        (entry.items.length
                            ? '<ul class="cl-list">' + entry.items.map((it) => '<li>' + escapeHtml(it) + '</li>').join('') + '</ul>'
                            : '') +
                    '</div>'
                )).join('') +
              '</div>'
            : '';

        box.innerHTML =
            '<div class="cl-head">' +
                '<div class="cl-head-left">' +
                    '<span class="cl-ver">v' + escapeHtml(displayVer) + '</span>' +
                    '<span class="cl-title">' + escapeHtml(latest.title || "What's New") + '</span>' +
                '</div>' +
                '<div class="cl-head-btns">' +
                    '<button type="button" class="cl-icon-btn cl-min-btn" title="Minimize / Expand" aria-label="Minimize">&minus;</button>' +
                    '<button type="button" class="cl-icon-btn cl-close-btn" title="Dismiss" aria-label="Dismiss">&times;</button>' +
                '</div>' +
            '</div>' +
            '<div class="cl-body">' +
                latestItemsHtml +
                olderHtml +
            '</div>' +
            '<div class="cl-foot">' +
                (older.length
                    ? '<button type="button" class="cl-hist-btn" data-cl-act="toggle-older">Previous (' + older.length + ')</button>'
                    : '<span></span>') +
                '<button type="button" class="primary" data-cl-act="dismiss">Got it</button>' +
            '</div>';

        const minBtn = box.querySelector('.cl-min-btn');
        const closeBtn = box.querySelector('.cl-close-btn');
        const dismissBtn = box.querySelector('[data-cl-act="dismiss"]');
        const histBtn = box.querySelector('[data-cl-act="toggle-older"]');
        const olderEl = box.querySelector('.cl-older');

        if (minBtn) {
            minBtn.addEventListener('click', () => {
                const minimized = box.classList.toggle('is-minimized');
                minBtn.innerHTML = minimized ? '&#9633;' : '&minus;';
                minBtn.setAttribute('aria-label', minimized ? 'Expand' : 'Minimize');
            });
        }
        if (closeBtn) closeBtn.addEventListener('click', () => closeUpdateChangelog(true));
        if (dismissBtn) dismissBtn.addEventListener('click', () => closeUpdateChangelog(true));
        if (histBtn && olderEl) {
            histBtn.addEventListener('click', () => {
                const nextHidden = !olderEl.hidden;
                olderEl.hidden = nextHidden;
                histBtn.textContent = nextHidden ? ('Previous (' + older.length + ')') : 'Hide previous';
            });
        }

        shadow.appendChild(box);
        themedBoxes.add(box);
        applyThemeToBox(box);
        openPopover(wrapper, true);
        changelogWrapper = wrapper;

        if (!opts.manual) {
            markChangelogSeen(currentVer);
        }
    }

    function maybeAutoShowChangelog() {
        if (changelogAutoChecked || !document.body) return;
        changelogAutoChecked = true;
        const currentVer = getCurrentScriptVersion();
        let seenVer = '';
        try { seenVer = localStorage.getItem(CHANGELOG_SEEN_KEY) || ''; } catch (_) {}
        if (seenVer === currentVer) return;
        setTimeout(() => {
            if (!document.body) return;
            showUpdateChangelog({ manual: false });
        }, 450);
    }

    // ============================================================ SECTION 8: Stock Build Popout Controller
    const MENU_POS_KEY = 'tm_ticket_menu_pos_v1';
    const DEFAULT_MENU_POS = { left: 16, top: 16 };
    let activeCreatePage = null;
    let createSession = null;
    let unifiedValues = {};
    let buildPopoutWrapper = null;
    let buildPopoutSession = null;
    let transferPopoutWrapper = null;
    let transferPopoutSession = null;
    const activeStockControllers = new Set();

    function getEffectiveStockPngPresetKey() {
        let enabled = true;
        let preset = 'autoscale';
        try {
            const rawEn = localStorage.getItem(AUTOSCALE_PREF_KEY);
            if (rawEn !== null) enabled = rawEn === 'true';
            const rawPr = localStorage.getItem(AUTOSCALE_PRESET_KEY);
            if (rawPr && AUTOSCALE_PRESETS[rawPr]) preset = rawPr;
        } catch (_) {}
        return enabled ? preset : 'standard';
    }

    function loadBuildEdgeBottom() {
        try {
            const raw = localStorage.getItem(BUILD_EDGE_POS_KEY);
            if (!raw) return DEFAULT_BUILD_EDGE_BOTTOM;
            const parsed = JSON.parse(raw);
            const bottom = Number(parsed && parsed.bottom);
            if (Number.isFinite(bottom)) return bottom;
        } catch (_) {}
        return DEFAULT_BUILD_EDGE_BOTTOM;
    }

    function saveBuildEdgeBottom(bottom) {
        try {
            localStorage.setItem(BUILD_EDGE_POS_KEY, JSON.stringify({ bottom: Math.round(bottom) }));
        } catch (_) {}
    }

    function clampBuildEdgeBottom(bottom, box) {
        const vh = window.innerHeight || document.documentElement.clientHeight || 800;
        const h = (box && box.offsetHeight) ? box.offsetHeight : 54;
        const margin = 12;
        const maxBottom = Math.max(margin, vh - h - margin);
        return Math.min(maxBottom, Math.max(margin, Math.round(bottom)));
    }

    function loadBuildExpandedPref() {
        try {
            return localStorage.getItem(BUILD_EXPANDED_KEY) === 'true';
        } catch (_) {
            return false;
        }
    }

    function saveBuildExpandedPref(expanded) {
        try {
            localStorage.setItem(BUILD_EXPANDED_KEY, expanded ? 'true' : 'false');
        } catch (_) {}
    }

    function loadMenuPos() {
        try {
            const raw = localStorage.getItem(MENU_POS_KEY);
            if (!raw) return Object.assign({}, DEFAULT_MENU_POS);
            const parsed = JSON.parse(raw);
            const left = Number(parsed && parsed.left);
            const top = Number(parsed && parsed.top);
            if (Number.isFinite(left) && Number.isFinite(top)) return { left, top };
        } catch (_) {}
        return Object.assign({}, DEFAULT_MENU_POS);
    }

    function saveMenuPos(pos) {
        try {
            localStorage.setItem(MENU_POS_KEY, JSON.stringify({ left: Math.round(pos.left), top: Math.round(pos.top) }));
        } catch (_) {}
    }

    function clampMenuPos(pos, box) {
        const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
        const vh = window.innerHeight || document.documentElement.clientHeight || 800;
        const w = (box && box.offsetWidth) ? box.offsetWidth : 280;
        const h = (box && box.offsetHeight) ? box.offsetHeight : 48;
        const margin = 8;
        return {
            left: Math.min(Math.max(margin, vw - w - margin), Math.max(margin, pos.left)),
            top: Math.min(Math.max(margin, vh - h - margin), Math.max(margin, pos.top)),
        };
    }

    const POPOUT_COMMON_CSS = BASE_CSS + `
        .box {
            width: 540px;
            max-width: calc(100vw - 24px);
            max-height: calc(100vh - 24px);
            display: flex;
            flex-direction: column;
            transform-origin: top left;
            position: relative;
        }
        .box.collapsed { width: auto; min-width: 288px; }
        .mini-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 9px 12px;
            background: var(--th-surface, #202025);
            cursor: grab;
            user-select: none;
            touch-action: none;
        }
        .mini-bar.dragging { cursor: grabbing; }
        .drag-grip { color: var(--th-muted, #a1a1aa); font-size: 14px; line-height: 1; letter-spacing: -1px; opacity: 0.78; }
        .mini-info { display: flex; align-items: center; gap: 7px; padding: 3px 6px 3px 2px; border-radius: 6px; min-width: 0; flex: 1; }
        .mini-info:hover { background: var(--th-hover, rgba(255,255,255,0.06)); }
        .mini-title { font-weight: 600; font-size: 13px; color: var(--th-text, #f4f4f5); white-space: nowrap; }
        .ticket-id-badge {
            font-size: 14.5px;
            font-weight: 800;
            letter-spacing: 0.03em;
            color: var(--th-accent-text, #fde68a);
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
        }
        .mini-stock-pill {
            font-family: ui-monospace, Menlo, monospace;
            font-size: 10.5px;
            font-weight: 700;
            padding: 2px 6px;
            border-radius: 5px;
            border: 1px solid var(--th-line);
            background: var(--th-input-bg);
            color: var(--th-muted);
            white-space: nowrap;
        }
        .mini-stock-pill.ok {
            border-color: rgba(52, 211, 153, 0.55);
            background: rgba(16, 185, 129, 0.14);
            color: #34d399;
        }
        .mini-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
        .mini-actions button { padding: 5px 10px; font-size: 12px; }
        .box.build-box {
            width: auto;
            max-width: calc(100vw - 10px);
            max-height: calc(100vh - 24px);
            flex-direction: row;
            align-items: stretch;
            border-right: none;
            border-radius: var(--th-radius, 12px) 0 0 var(--th-radius, 12px);
            transform-origin: right center;
            animation: tm-edge-in 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .box.build-box[data-has-border-grad="1"]::before {
            padding: var(--th-border-w, 1px) 0 var(--th-border-w, 1px) var(--th-border-w, 1px);
        }
        @keyframes tm-edge-in {
            from { opacity: 0; transform: translateX(20px); }
            to { opacity: 1; transform: translateX(0); }
        }
        .box.build-box.collapsed {
            width: auto;
            min-width: 0;
        }
        .build-edge-handle {
            appearance: none;
            flex: 0 0 auto;
            width: 26px;
            min-height: 58px;
            padding: 7px 2px;
            margin: 0;
            border: none;
            border-radius: 0;
            background: transparent;
            color: var(--th-accent-text, var(--th-accent, #f5c451));
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 4px;
            cursor: pointer;
            user-select: none;
            touch-action: none;
            transition: background 0.16s ease, color 0.16s ease;
        }
        .build-edge-handle:hover {
            background: var(--th-hover, rgba(255, 255, 255, 0.08));
        }
        .build-edge-handle:hover .build-edge-chevron {
            transform: translateX(-1.5px);
        }
        .box.build-box:not(.collapsed) .build-edge-handle:hover .build-edge-chevron {
            transform: rotate(180deg) translateX(-1.5px);
        }
        .build-edge-handle.dragging {
            cursor: grabbing;
        }
        .box.build-box:not(.collapsed) .build-edge-handle {
            border-right: 1px solid var(--th-line, rgba(255, 255, 255, 0.1));
        }
        .build-edge-chevron {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 16px;
            height: 16px;
            transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
            transform: rotate(0deg);
        }
        .box.build-box:not(.collapsed) .build-edge-chevron {
            transform: rotate(180deg);
        }
        .build-edge-dots {
            display: flex;
            flex-direction: column;
            gap: 2.5px;
            opacity: 0.48;
        }
        .build-edge-dots span {
            width: 3px;
            height: 3px;
            border-radius: 999px;
            background: currentColor;
            display: block;
        }
        .build-edge-badge {
            font-family: ui-monospace, Menlo, monospace;
            font-size: 9.5px;
            font-weight: 800;
            line-height: 1;
            padding: 2px 4px;
            border-radius: 999px;
            background: rgba(16, 185, 129, 0.22);
            border: 1px solid rgba(52, 211, 153, 0.55);
            color: #34d399;
        }
        .build-edge-label {
            font-family: ui-monospace, Menlo, monospace;
            font-size: 8.5px;
            font-weight: 800;
            letter-spacing: 0.04em;
            line-height: 1;
            opacity: 0.85;
            text-transform: uppercase;
        }
        .transfer-edge-handle {
            color: #fda4af;
        }
        .transfer-edge-handle .build-edge-badge {
            background: rgba(244, 63, 94, 0.22);
            border-color: rgba(251, 113, 133, 0.55);
            color: #fda4af;
        }
        .build-edge-badge[hidden] { display: none; }
        .box.build-box:not(.collapsed) .build-edge-badge { display: none; }
        .build-drawer-content {
            display: flex;
            flex-direction: column;
            width: 536px;
            max-width: calc(100vw - 36px);
            min-height: 0;
            max-height: calc(100vh - 24px);
            animation: tm-drawer-reveal 0.18s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes tm-drawer-reveal {
            from { opacity: 0; transform: translateX(12px); }
            to { opacity: 1; transform: translateX(0); }
        }
        .box.build-box.collapsed .build-drawer-content,
        .build-drawer-content[hidden] {
            display: none !important;
        }
        .mini-actions button.build-arrow-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 28px;
            height: 26px;
            padding: 0;
            line-height: 1;
        }
        .popout-body { display: flex; flex-direction: column; flex: 1; min-height: 0; border-top: 1px solid var(--th-line, rgba(255,255,255,0.08)); }
        .box.collapsed .popout-body { display: none; }

        .ticket-summary-strip {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 8px 14px;
            background: var(--th-surface-alt, rgba(0, 0, 0, 0.24));
            border-bottom: 1px solid var(--th-line, rgba(255,255,255,0.08));
        }
        .summary-main { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
        .summary-customer { font-size: 12.5px; font-weight: 700; color: var(--th-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .summary-sub { font-size: 11px; color: var(--th-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .summary-badges { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
        .summary-tag {
            font-family: ui-monospace, Menlo, monospace;
            font-size: 10.5px;
            font-weight: 600;
            padding: 3px 7px;
            border-radius: 6px;
            border: 1px solid var(--th-line);
            background: var(--th-input-bg);
            color: var(--th-text);
            white-space: nowrap;
        }
        .summary-tag.ok { border-color: rgba(52, 211, 153, 0.5); color: #34d399; background: rgba(16, 185, 129, 0.1); }
        .summary-tag.transfer { border-color: var(--th-accent-border); color: var(--th-accent-text); background: var(--th-accent-soft); }

        .scroll-body { overflow-y: auto; flex: 1; min-height: 0; padding-bottom: 8px; }
        .field-row { display: flex; flex-direction: column; gap: 3.5px; min-width: 0; }
        .field-row.full { grid-column: span 2; }
        .field-row > label, .field-label-row > label { font-size: 11px; font-weight: 600; color: var(--th-muted, #a1a1aa); letter-spacing: 0.01em; }
        .field-row input[type="text"], .field-row select, .field-row textarea, .panel-select {
            width: 100%; background: var(--th-input-bg, #232329); color: var(--th-text, #f4f4f5);
            border: 1px solid var(--th-line, rgba(255,255,255,0.12)); border-radius: var(--th-btn-radius, 7px);
            padding: 6.5px 9px; font: inherit; font-size: 12.5px; line-height: 1.35; resize: vertical;
            transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
        }
        .field-row select option, .panel-select option { background: var(--th-solid-bg, var(--th-bg, #1c1c1c)); color: var(--th-text, #f4f4f5); }
        .field-row input[type="text"]:focus, .field-row select:focus, .field-row textarea:focus, .panel-select:focus {
            outline: none; border-color: var(--th-accent); background: var(--th-input-focus-bg);
            box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18));
        }
        .field-row input.price-input { font-family: ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; font-weight: 600; color: var(--th-accent-text); }

        .panel-card {
            margin: 6px 14px;
            padding: 10px 11px;
            border-radius: var(--th-btn-radius, 7px);
            border: 1px solid var(--th-line, rgba(255,255,255,0.12));
            background: var(--th-input-bg, #232329);
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .panel-title { font-size: 11.5px; font-weight: 600; color: var(--th-text, #f4f4f5); }
        .panel-meta { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: var(--th-muted, #a1a1aa); }
        .panel-meta.ok { color: #34d399; }

        .foot { display: flex; gap: 8px; padding: 10px 14px; background: var(--th-surface, #202025); border-top: 1px solid var(--th-line); }
        .foot button { flex: 1; font-size: 12px; padding: 7px 8px; }

        .modal-overlay {
            position: absolute; inset: 0; z-index: 25;
            background: rgba(10, 10, 14, 0.84); backdrop-filter: blur(3px);
            display: flex; align-items: center; justify-content: center; padding: 14px;
        }
        .modal-overlay[hidden] { display: none; }
        .modal-card {
            width: 100%; max-height: 100%; display: flex; flex-direction: column;
            background: var(--th-solid-bg, var(--th-bg, #17171a)); color: var(--th-text);
            border: 1px solid var(--th-accent-border); border-radius: var(--th-radius);
            box-shadow: var(--th-shadow); overflow: hidden;
        }
        .modal-head {
            padding: 10px 13px; background: var(--th-accent-soft);
            border-bottom: 1px solid var(--th-line);
            display: flex; align-items: center; justify-content: space-between; gap: 8px;
        }
        .modal-title { font-size: 13px; font-weight: 700; color: var(--th-accent-text); }
        .modal-sub { font-size: 11px; color: var(--th-text); opacity: 0.9; padding: 8px 13px 0; }
        .modal-body { padding: 10px 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
        .modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 9px 13px; background: var(--th-surface); border-top: 1px solid var(--th-line); }

        .parts-editor-wrap { display: flex; flex-direction: column; gap: 5px; }
        .parts-editor-row {
            display: grid;
            grid-template-columns: 1.55fr 0.95fr 0.44fr 0.72fr 0.8fr 24px;
            gap: 5px;
            align-items: center;
        }
        .parts-editor-row input {
            width: 100%;
            min-width: 0;
            background: var(--th-surface, #1b1b20);
            color: var(--th-text, #f4f4f5);
            border: 1px solid var(--th-line, rgba(255,255,255,0.12));
            border-radius: 6px;
            padding: 5px 6px;
            font: inherit;
            font-size: 11.5px;
            transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .parts-editor-row input.parts-qty-input { text-align: center; }
        .parts-editor-row input.parts-num-input { text-align: right; font-variant-numeric: tabular-nums; }
        .parts-editor-row input.parts-ext-input {
            text-align: right;
            font-variant-numeric: tabular-nums;
            background: var(--th-input-bg, rgba(0, 0, 0, 0.22));
            color: var(--th-accent-text, #fde68a);
            font-weight: 600;
            cursor: default;
        }
        .parts-editor-row input:focus { outline: none; border-color: var(--th-accent); box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18)); }
        .parts-remove-btn {
            width: 24px;
            padding: 4px 0;
            font-size: 11px;
            color: var(--th-muted);
            line-height: 1;
            text-align: center;
        }
        .parts-remove-btn:hover:not(:disabled),
        .stock-slot-btns [data-slot-act="del"]:hover:not(:disabled) {
            background: rgba(239, 68, 68, 0.16);
            border-color: rgba(248, 113, 113, 0.55);
            color: #fca5a5;
        }
        .parts-editor-head {
            display: grid;
            grid-template-columns: 1.55fr 0.95fr 0.44fr 0.72fr 0.8fr 24px;
            gap: 5px;
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            color: var(--th-muted);
            padding: 0 2px;
        }
        .parts-editor-head.has-scanner,
        .parts-editor-row.has-scanner {
            grid-template-columns: 1.32fr 1.34fr 0.38fr 0.66fr 0.72fr 22px;
        }
        .stock-serial-row,
        .parts-serial-wrap {
            display: flex;
            align-items: center;
            gap: 3px;
            min-width: 0;
        }
        .stock-serial-row input,
        .parts-serial-wrap input {
            flex: 1;
            min-width: 0;
        }
        .scan-barcode-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 3px;
            flex-shrink: 0;
            height: 27px;
            padding: 0 6px;
            border-radius: 6px;
            border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.45));
            background: var(--th-accent-soft, rgba(245, 196, 81, 0.14));
            color: var(--th-accent-text, #fde68a);
            cursor: pointer;
            font-size: 10.5px;
            font-weight: 600;
            line-height: 1;
            transition: filter 0.14s ease, border-color 0.14s ease, background 0.14s ease;
        }
        .parts-serial-wrap .scan-barcode-btn {
            width: 22px;
            height: 24px;
            padding: 0;
        }
        .scan-barcode-btn:hover {
            filter: brightness(1.1);
            border-color: var(--th-accent, #f5c451);
        }
        .stock-inline-barcode {
            margin-top: 4px;
            background: #ffffff;
            border: 1px solid rgba(255, 255, 255, 0.22);
            border-radius: 6px;
            padding: 4px 6px 3px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: transform 0.12s ease, box-shadow 0.12s ease;
        }
        .stock-inline-barcode[hidden] { display: none; }
        .stock-inline-barcode:hover {
            box-shadow: 0 0 0 2px var(--th-accent-border, rgba(245, 196, 81, 0.55));
        }
        .stock-inline-barcode svg {
            display: block;
            width: 100%;
            max-width: 240px;
            height: 36px;
        }
        .parts-totals-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding-top: 6px;
            margin-top: 2px;
            border-top: 1px dashed var(--th-line, rgba(255,255,255,0.12));
            font-family: ui-monospace, Menlo, monospace;
            font-variant-numeric: tabular-nums;
            font-size: 10.8px;
            color: var(--th-muted);
        }
        .parts-totals-bar strong { color: var(--th-accent-text, #fde68a); font-weight: 700; }
        .stock-cost-label-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
        }
        .stock-cost-auto-tag {
            font-size: 9.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            color: #34d399;
        }
        .stock-cost-auto-tag[hidden] { display: none; }
        .stock-cost-sync-btn {
            padding: 1px 6px;
            font-size: 10px;
            font-weight: 600;
            border-radius: 5px;
            border-color: var(--th-accent-border);
            color: var(--th-accent-text);
        }
        .stock-cost-sync-btn[hidden] { display: none; }
        .stock-build-panel { display: flex; flex-direction: column; gap: 10px; padding: 10px 14px 8px; }
        .stock-build-panel[hidden] { display: none; }
        .stock-section-card {
            padding: 10px 11px;
            border-radius: var(--th-btn-radius, 7px);
            border: 1px solid var(--th-line, rgba(255,255,255,0.12));
            background: var(--th-surface-alt, rgba(0, 0, 0, 0.16));
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .stock-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
        .stock-id-row { display: flex; gap: 5px; align-items: center; }
        .stock-id-row input { flex: 1; font-family: ui-monospace, Menlo, monospace; font-weight: 700; color: var(--th-accent-text); }
        .stock-id-gen-btn { padding: 6px 8px; font-size: 11px; }
        .stock-queue-card {
            margin: 0;
            padding: 10px 11px;
            border-radius: var(--th-btn-radius, 7px);
            border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.35));
            background: var(--th-surface-alt, rgba(0, 0, 0, 0.24));
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .stock-presets-bar {
            display: flex;
            align-items: center;
            gap: 5px;
            flex-wrap: wrap;
        }
        .stock-presets-bar select {
            flex: 1;
            min-width: 140px;
            font-size: 11px;
            padding: 4px 7px;
        }
        .stock-presets-bar button,
        .stock-preset-save-row button {
            font-size: 11px;
            padding: 4px 8px;
            min-height: 26px;
        }
        .stock-preset-save-row {
            display: flex;
            align-items: center;
            gap: 5px;
            padding-top: 2px;
        }
        .stock-preset-save-row[hidden] { display: none; }
        .stock-preset-save-row input {
            flex: 1;
            min-width: 120px;
            font-size: 11.5px;
            padding: 5px 8px;
        }
        .stock-queue-actions { display: flex; flex-wrap: wrap; gap: 6px; }
        .stock-queue-actions button { font-size: 11.5px; padding: 5px 9px; }
        .stock-queue-actions .stock-add-btn { flex: 1; }
        .history-toolbar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            flex-wrap: wrap;
            margin-bottom: 8px;
        }
        .history-toolbar input { flex: 1; min-width: 140px; font-size: 11.5px; padding: 5px 8px; }
        .history-profile-bar {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
            margin-bottom: 8px;
            padding: 7px 9px;
            border-radius: 7px;
            border: 1px solid var(--th-line);
            background: var(--th-input-bg);
        }
        .history-profile-bar label {
            display: flex;
            flex-direction: column;
            gap: 3px;
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: var(--th-muted);
        }
        .history-profile-bar input,
        .history-profile-bar select {
            width: 100%;
            font-size: 11.5px;
            padding: 4.5px 7px;
            background: var(--th-surface, #1b1b20);
            color: var(--th-text);
            border: 1px solid var(--th-line);
            border-radius: 6px;
        }
        .history-list { display: flex; flex-direction: column; gap: 6px; max-height: 330px; overflow-y: auto; }
        .history-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 7px 9px;
            border-radius: 7px;
            border: 1px solid var(--th-line);
            background: var(--th-input-bg);
        }
        .history-row-info { min-width: 0; flex: 1; }
        .history-row-title { font-size: 12px; font-weight: 700; color: var(--th-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .history-row-sub { font-size: 10.5px; color: var(--th-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .history-row-meta { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--th-accent-text); margin-right: 6px; white-space: nowrap; }
        .stock-pages-list { display: flex; flex-direction: column; gap: 8px; }
        .stock-page-group {
            border: 1px solid var(--th-line);
            border-radius: 7px;
            background: var(--th-input-bg);
            padding: 7px 8px;
            display: flex;
            flex-direction: column;
            gap: 5px;
        }
        .stock-page-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            font-size: 10.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            color: var(--th-accent-text);
        }
        .stock-page-head-right {
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }
        .stock-slot-pips { display: inline-flex; align-items: center; gap: 3px; }
        .stock-slot-pip {
            width: 10px;
            height: 6px;
            border-radius: 2px;
            border: 1px solid var(--th-line);
            background: transparent;
        }
        .stock-slot-pip.filled {
            background: #34d399;
            border-color: #10b981;
        }
        .stock-slot-item {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 6px 8px;
            border-radius: 6px;
            border: 1px solid var(--th-line);
            background: var(--th-surface, #1b1b20);
            transition: border-color 0.14s ease, background 0.14s ease;
        }
        .stock-slot-item:hover {
            border-color: var(--th-accent-border, rgba(245, 196, 81, 0.35));
        }
        .stock-slot-item.editing {
            border-color: var(--th-accent);
            background: var(--th-accent-soft);
        }
        .stock-slot-info { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
        .stock-slot-main { font-size: 11.5px; font-weight: 600; color: var(--th-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .stock-slot-sub { font-size: 10.5px; color: var(--th-muted); font-family: ui-monospace, Menlo, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .stock-slot-btns { display: flex; gap: 4px; flex-shrink: 0; }
        .stock-slot-btns button { padding: 3px 7px; font-size: 10.5px; }
        .stock-empty-msg { font-size: 11px; color: var(--th-muted); line-height: 1.4; padding: 4px 2px; }
        .field-group-label {
            grid-column: span 2;
            font-size: 10.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: var(--th-accent-text, #fde68a);
            padding-top: 4px;
            padding-bottom: 2px;
            border-bottom: 1px solid var(--th-line, rgba(255,255,255,0.08));
        }
        .field-label-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
        .swap-btn { padding: 1px 6px; font-size: 10.5px; color: var(--th-accent-text, #fde68a); border-color: var(--th-accent-border); background: var(--th-accent-soft); }
        .switch-row { flex-direction: row; align-items: center; justify-content: space-between; padding: 6px 10px; border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); background: var(--th-input-bg); }
        .switch-label-wrap label { font-size: 12px; font-weight: 500; color: var(--th-text); }
        .switch-btn { display: inline-flex; align-items: center; gap: 8px; border: none; background: transparent; padding: 0; color: var(--th-text); }
        .switch-state { font-size: 11.5px; font-weight: 600; min-width: 24px; text-align: right; color: var(--th-muted); }
        .switch-btn.is-on .switch-state { color: #34d399; }
        .switch-track { position: relative; display: inline-flex; align-items: center; width: 38px; height: 20px; border-radius: 999px; background: rgba(161, 161, 170, 0.35); border: 1px solid var(--th-line); transition: background 0.16s ease; }
        .switch-btn.is-on .switch-track { background: #059669; border-color: #047857; }
        .switch-thumb { width: 14px; height: 14px; border-radius: 999px; background: #ffffff; transform: translateX(2px); transition: transform 0.16s ease; }
        .switch-btn.is-on .switch-thumb { transform: translateX(20px); }
        .tri-check-row { grid-column: span 2; display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); background: var(--th-input-bg); }
        .tri-check-label { font-size: 12px; font-weight: 500; color: var(--th-text); line-height: 1.25; }
        .tri-check-group { display: inline-flex; align-items: center; gap: 3px; padding: 2px; border-radius: 6px; border: 1px solid var(--th-line); background: var(--th-surface, #1b1b20); flex-shrink: 0; }
        .tri-check-btn { padding: 3px 8px; min-height: 22px; font-size: 11px; font-weight: 600; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--th-muted); cursor: pointer; line-height: 1.2; transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease; }
        .tri-check-btn:hover { color: var(--th-text); background: var(--th-hover); }
        .tri-check-btn.active[data-tri-opt="yes"], .tri-check-btn.active[data-trf-tri-opt="yes"] { background: rgba(16, 185, 129, 0.2); border-color: rgba(52, 211, 153, 0.55); color: #34d399; }
        .tri-check-btn.active[data-tri-opt="no"], .tri-check-btn.active[data-trf-tri-opt="no"] { background: rgba(244, 63, 94, 0.2); border-color: rgba(251, 113, 133, 0.55); color: #fda4af; }
        .tri-check-btn.active[data-tri-opt="blank"], .tri-check-btn.active[data-trf-tri-opt="blank"] { background: var(--th-accent-soft, rgba(245, 196, 81, 0.16)); border-color: var(--th-accent-border, rgba(245, 196, 81, 0.45)); color: var(--th-accent-text, #fde68a); }
        .parts-fees-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding-top: 4px; }
        .parts-fee-field, .parts-note-field { display: flex; flex-direction: column; gap: 3px; }
        .parts-fee-field label, .parts-note-field label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--th-muted); }
        .parts-fee-field input, .parts-note-field textarea {
            width: 100%; background: var(--th-surface, #1b1b20); color: var(--th-text, #f4f4f5);
            border: 1px solid var(--th-line, rgba(255,255,255,0.12)); border-radius: 6px; padding: 5px 7px; font: inherit; font-size: 11.5px;
        }
        .parts-fee-field input { text-align: right; font-family: ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; }
        .parts-note-field textarea { resize: vertical; min-height: 36px; }
        .parts-fee-field input:focus, .parts-note-field textarea:focus { outline: none; border-color: var(--th-accent); box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18)); }
        .disclaimer-dropdown { position: relative; }
        .disclaimer-dropdown-btn { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--th-input-bg); color: var(--th-text); border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); padding: 7px 9px; text-align: left; font-weight: 400; }
        .disclaimer-dropdown-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
        .disclaimer-dropdown-label.placeholder { color: var(--th-muted); }
        .disclaimer-dropdown-menu { margin-top: 5px; background: var(--th-surface); border: 1px solid var(--th-accent-border); border-radius: var(--th-btn-radius); padding: 5px; display: flex; flex-direction: column; gap: 3px; }
        .disclaimer-dropdown-menu[hidden] { display: none; }
        .disclaimer-menu-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 7px 5px; margin-bottom: 2px; border-bottom: 1px solid var(--th-line); }
        .disclaimer-menu-cat { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--th-accent-text, #fde68a); }
        .disclaimer-menu-all-btn { padding: 2px 7px; font-size: 10px; font-weight: 600; border-radius: 5px; border: 1px solid var(--th-line); background: var(--th-input-bg); color: var(--th-muted); cursor: pointer; }
        .disclaimer-menu-all-btn:hover { color: var(--th-text); border-color: var(--th-accent-border); }
        .disclaimer-dropdown-option { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
        .disclaimer-dropdown-option:hover { background: var(--th-hover); }
        .disclaimer-dropdown-option input[type="checkbox"] { margin: 2px 0 0; accent-color: var(--th-accent); }
        .disclaimer-option-text { display: flex; flex-direction: column; gap: 1px; }
        .disclaimer-option-title { font-size: 12px; font-weight: 500; }
        .disclaimer-option-desc { font-size: 10.5px; color: var(--th-muted); }
        .transfer-attn-banner {
            display: flex; align-items: center; justify-content: space-between; gap: 8px;
            padding: 7px 10px; border-radius: 7px;
            border: 1px solid rgba(244, 63, 94, 0.45);
            background: rgba(244, 63, 94, 0.12);
            color: #fecdd3; font-size: 11px; font-weight: 700; letter-spacing: 0.03em;
        }
        .transfer-attn-banner.is-empty {
            border-color: rgba(245, 158, 11, 0.45);
            background: rgba(245, 158, 11, 0.1);
            color: #fde68a; font-weight: 600;
        }
        .transfer-mini-pill {
            font-family: ui-monospace, Menlo, monospace; font-size: 10px; font-weight: 700;
            padding: 2px 6px; border-radius: 5px;
            border: 1px solid rgba(251, 113, 133, 0.45);
            background: rgba(244, 63, 94, 0.16); color: #fda4af; white-space: nowrap;
        }
    `;

    const SCAN_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="8" y1="8" x2="8" y2="16"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="16" y1="8" x2="16" y2="16"/></svg>';
    const BARCODE_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="8" x2="6" y2="16"/><line x1="9.5" y1="8" x2="9.5" y2="16"/><line x1="12.5" y1="8" x2="12.5" y2="16"/><line x1="16" y1="8" x2="16" y2="16"/><line x1="18.5" y1="8" x2="18.5" y2="16"/></svg>';

    function openStockBarcodeScannerModal({ title, initialValue, onScan, onOpenGenerator }) {
        closeActiveStockBarcodeModal();
        const wrap = makePopoverWrapper('tm-barcode-scan-wrapper', {
            inset: '0',
            width: '100vw',
            height: '100vh',
            left: '0',
            top: '0',
        });
        const sh = wrap.attachShadow({ mode: 'open' });
        const scanCss = BASE_CSS + `
            .bs-backdrop {
                position: fixed; inset: 0; width: 100vw; height: 100vh;
                display: flex; align-items: center; justify-content: center; padding: 18px;
                background: rgba(8, 10, 15, 0.8); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
            }
            .box.bs-dialog {
                width: 440px; max-width: calc(100vw - 28px); max-height: calc(100vh - 32px);
                display: flex; flex-direction: column; overflow: hidden;
                border: 1.5px solid var(--th-accent-border, rgba(245, 196, 81, 0.55));
                box-shadow: var(--th-shadow, 0 24px 60px rgba(0, 0, 0, 0.78));
            }
            .bs-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 11px 14px; background: var(--th-surface, #202025);
                border-bottom: 1px solid var(--th-line);
            }
            .bs-title-wrap { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
            .bs-title { font-size: 13px; font-weight: 700; color: var(--th-accent-text, #fde68a); }
            .bs-sub { font-size: 10.5px; color: var(--th-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .bs-body { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
            .bs-stage {
                position: relative; width: 100%; aspect-ratio: 16 / 10; min-height: 170px;
                border-radius: 8px; overflow: hidden; background: #090b10;
                border: 1px solid var(--th-line); display: flex; align-items: center; justify-content: center;
            }
            .bs-stage video { width: 100%; height: 100%; object-fit: cover; display: block; }
            .bs-stage video[hidden] { display: none; }
            .bs-reticle {
                position: absolute; inset: 18% 12%; pointer-events: none;
                border: 2px solid rgba(245, 196, 81, 0.85); border-radius: 8px;
                box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.34);
            }
            .bs-reticle[hidden] { display: none; }
            .bs-laser {
                position: absolute; left: 6%; right: 6%; top: 50%; height: 2px;
                background: linear-gradient(90deg, transparent, #f5c451, #ef4444, #f5c451, transparent);
                box-shadow: 0 0 8px rgba(245, 196, 81, 0.8);
                animation: bsLaserSweep 1.9s ease-in-out infinite;
            }
            @keyframes bsLaserSweep {
                0%, 100% { transform: translateY(-28px); opacity: 0.75; }
                50% { transform: translateY(28px); opacity: 1; }
            }
            .bs-placeholder {
                padding: 16px; text-align: center; font-size: 11.5px; color: var(--th-muted); line-height: 1.45;
            }
            .bs-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
            .bs-controls select {
                flex: 1; min-width: 140px; background: var(--th-input-bg); color: var(--th-text);
                border: 1px solid var(--th-line); border-radius: 6px; padding: 5px 8px; font-size: 11px;
            }
            .bs-status {
                font-size: 11px; padding: 6px 9px; border-radius: 6px;
                border: 1px solid var(--th-line); background: var(--th-panel-bg); color: var(--th-muted);
            }
            .bs-status.ok {
                border-color: rgba(34, 197, 94, 0.45); background: rgba(34, 197, 94, 0.14); color: #86efac;
            }
            .bs-status.err {
                border-color: rgba(248, 113, 113, 0.45); background: rgba(239, 68, 68, 0.14); color: #fecaca;
            }
            .bs-input-row { display: flex; flex-direction: column; gap: 4px; }
            .bs-input-row label {
                font-size: 10.5px; font-weight: 600; color: var(--th-muted); text-transform: uppercase; letter-spacing: 0.04em;
            }
            .bs-input-row input {
                width: 100%; box-sizing: border-box; background: var(--th-input-bg); color: var(--th-text);
                border: 1px solid var(--th-accent-border); border-radius: 6px; padding: 7px 9px;
                font-family: ui-monospace, Menlo, monospace; font-size: 13px; font-weight: 600;
            }
            .bs-input-row input:focus { outline: none; border-color: var(--th-accent); box-shadow: 0 0 0 2px var(--th-accent-soft); }
            .bs-foot {
                display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
                padding: 9px 14px; background: var(--th-surface, #202025); border-top: 1px solid var(--th-line);
            }
            .bs-foot-actions { display: flex; gap: 6px; margin-left: auto; }
        `;

        const backdrop = document.createElement('div');
        backdrop.className = 'bs-backdrop';
        const card = document.createElement('div');
        card.className = 'box bs-dialog';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.innerHTML =
            '<div class="bs-head">' +
                '<div class="bs-title-wrap">' +
                    '<span class="bs-title">From Stock · Barcode Scanner</span>' +
                    '<span class="bs-sub">' + escapeHtml(title || 'Scan Serial / SKU') + '</span>' +
                '</div>' +
                '<button type="button" data-bs-act="close">&times;</button>' +
            '</div>' +
            '<div class="bs-body">' +
                '<div class="bs-stage">' +
                    '<video data-bs-el="video" playsinline muted autoplay hidden></video>' +
                    '<div class="bs-reticle" data-bs-el="reticle" hidden><div class="bs-laser"></div></div>' +
                    '<div class="bs-placeholder" data-bs-el="placeholder">Starting camera... USB/Bluetooth scanners &amp; photo uploads also work below.</div>' +
                '</div>' +
                '<div class="bs-controls">' +
                    '<select data-bs-el="cam-select" hidden aria-label="Select camera"></select>' +
                    '<button type="button" data-bs-act="toggle-cam">Restart Camera</button>' +
                    '<button type="button" data-bs-act="pick-image">Scan Photo / Image</button>' +
                    '<input type="file" data-bs-el="file-input" accept="image/*" hidden />' +
                '</div>' +
                '<div class="bs-status" data-bs-el="status">Point camera at a barcode, upload a photo, or scan with a USB/Bluetooth scanner.</div>' +
                '<div class="bs-input-row">' +
                    '<label>USB Scanner / Manual Serial Input (Press Enter to Apply)</label>' +
                    '<input type="text" data-bs-el="input" placeholder="Scan with USB scanner or type serial / SKU..." autocomplete="off" />' +
                '</div>' +
            '</div>' +
            '<div class="bs-foot">' +
                (typeof onOpenGenerator === 'function'
                    ? '<button type="button" data-bs-act="open-gen" title="Switch to Code 128 Barcode Generator">' + BARCODE_ICON_SVG + '<span>Generate Barcode</span></button>'
                    : '<span></span>') +
                '<div class="bs-foot-actions">' +
                    '<button type="button" data-bs-act="close">Cancel</button>' +
                    '<button type="button" data-bs-act="apply" class="primary">Apply Serial</button>' +
                '</div>' +
            '</div>';

        backdrop.appendChild(card);
        attachShadowCss(sh, scanCss);
        sh.appendChild(backdrop);

        themedBoxes.add(card);
        applyThemeToBox(card);

        const videoEl = card.querySelector('[data-bs-el="video"]');
        const reticleEl = card.querySelector('[data-bs-el="reticle"]');
        const placeholderEl = card.querySelector('[data-bs-el="placeholder"]');
        const camSelectEl = card.querySelector('[data-bs-el="cam-select"]');
        const toggleCamBtn = card.querySelector('[data-bs-act="toggle-cam"]');
        const pickImgBtn = card.querySelector('[data-bs-act="pick-image"]');
        const fileInputEl = card.querySelector('[data-bs-el="file-input"]');
        const statusEl = card.querySelector('[data-bs-el="status"]');
        const inputEl = card.querySelector('[data-bs-el="input"]');
        const applyBtn = card.querySelector('[data-bs-act="apply"]');
        const openGenBtn = card.querySelector('[data-bs-act="open-gen"]');

        let stream = null;
        let scanTimer = null;
        let detector = null;
        let detectingFrame = false;
        let closed = false;

        function setStatus(msg, tone) {
            if (!statusEl) return;
            statusEl.textContent = msg;
            statusEl.classList.remove('ok', 'err');
            if (tone) statusEl.classList.add(tone);
        }

        function stopCamera() {
            if (scanTimer) {
                clearTimeout(scanTimer);
                scanTimer = null;
            }
            if (stream) {
                try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
                stream = null;
            }
            if (videoEl) {
                try { videoEl.pause(); } catch (_) {}
                videoEl.srcObject = null;
                videoEl.hidden = true;
            }
            if (reticleEl) reticleEl.hidden = true;
            if (placeholderEl) placeholderEl.hidden = false;
            if (toggleCamBtn) toggleCamBtn.textContent = 'Start Camera';
        }

        function closeModal() {
            if (closed) return;
            closed = true;
            stopCamera();
            window.removeEventListener('keydown', onModalKey, true);
            themedBoxes.delete(card);
            closePopoverWrapper(wrap);
            if (activeStockBarcodeModal === sessionApi) activeStockBarcodeModal = null;
        }

        function commitScannedValue(rawVal, fromAutoDetect) {
            const clean = String(rawVal || '').trim();
            if (!clean) {
                setStatus('Enter or scan a serial number before applying.', 'err');
                if (inputEl) inputEl.focus();
                return;
            }
            if (fromAutoDetect) playBarcodeBeep();
            if (inputEl) inputEl.value = clean;
            closeModal();
            if (typeof onScan === 'function') onScan(clean);
        }

        async function getBarcodeDetector() {
            if (detector) return detector;
            if (typeof window.BarcodeDetector !== 'function') return null;
            try {
                if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
                    const supported = await window.BarcodeDetector.getSupportedFormats();
                    const usable = BARCODE_SCANNER_FORMATS.filter((f) => supported.includes(f));
                    detector = usable.length > 0 ? new window.BarcodeDetector({ formats: usable }) : new window.BarcodeDetector();
                } else {
                    detector = new window.BarcodeDetector({ formats: BARCODE_SCANNER_FORMATS });
                }
            } catch (_) {
                try { detector = new window.BarcodeDetector(); } catch (_) { detector = null; }
            }
            return detector;
        }

        async function populateCameras(activeDeviceId) {
            if (!camSelectEl || !navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') return;
            try {
                const devices = await navigator.mediaDevices.enumerateDevices();
                const cams = devices.filter((d) => d.kind === 'videoinput');
                if (cams.length <= 1) {
                    camSelectEl.hidden = true;
                    camSelectEl.innerHTML = '';
                    return;
                }
                camSelectEl.innerHTML = '';
                cams.forEach((cam, idx) => {
                    const opt = document.createElement('option');
                    opt.value = cam.deviceId;
                    opt.textContent = cam.label || ('Camera ' + (idx + 1));
                    if (activeDeviceId && cam.deviceId === activeDeviceId) opt.selected = true;
                    camSelectEl.appendChild(opt);
                });
                camSelectEl.hidden = false;
            } catch (_) {}
        }

        function scheduleScanLoop() {
            if (closed || !stream || !detector || !videoEl) return;
            scanTimer = setTimeout(async () => {
                if (closed || !stream || !videoEl) return;
                if (!detectingFrame && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
                    detectingFrame = true;
                    try {
                        const codes = await detector.detect(videoEl);
                        if (!closed && Array.isArray(codes) && codes.length > 0) {
                            const hit = codes.find((c) => c && c.rawValue && String(c.rawValue).trim());
                            if (hit) {
                                commitScannedValue(hit.rawValue, true);
                                detectingFrame = false;
                                return;
                            }
                        }
                    } catch (_) {}
                    detectingFrame = false;
                }
                scheduleScanLoop();
            }, 180);
        }

        async function startCamera(deviceId) {
            stopCamera();
            if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
                if (placeholderEl) placeholderEl.textContent = 'Camera API unavailable in this browser. Use a USB/Bluetooth scanner, photo upload, or manual input below.';
                setStatus('Camera unavailable — USB scanner & photo upload remain active.', 'err');
                return;
            }
            const bd = await getBarcodeDetector();
            if (!bd) {
                if (placeholderEl) placeholderEl.textContent = 'Live camera BarcodeDetector is not supported by this browser. Use a USB/Bluetooth barcode scanner or type the serial below.';
                setStatus('Live BarcodeDetector unavailable in this browser — use USB/Bluetooth scanner or manual entry.', '');
                return;
            }
            setStatus('Requesting camera permission...', '');
            try {
                const videoConstraint = deviceId
                    ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
                    : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
                const media = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
                if (closed) {
                    try { media.getTracks().forEach((t) => t.stop()); } catch (_) {}
                    return;
                }
                stream = media;
                const track = media.getVideoTracks()[0];
                const trackSettings = track && typeof track.getSettings === 'function' ? track.getSettings() : {};
                await populateCameras(trackSettings.deviceId || deviceId);

                if (videoEl) {
                    videoEl.srcObject = media;
                    videoEl.hidden = false;
                    try { await videoEl.play(); } catch (_) {}
                }
                if (placeholderEl) placeholderEl.hidden = true;
                if (reticleEl) reticleEl.hidden = false;
                if (toggleCamBtn) toggleCamBtn.textContent = 'Stop Camera';
                setStatus('Camera active · Aim barcode inside the frame (or scan via USB below).', 'ok');
                scheduleScanLoop();
            } catch (err) {
                if (placeholderEl) {
                    placeholderEl.hidden = false;
                    placeholderEl.textContent = 'Camera blocked or not found (' + String(err && err.message ? err.message : err) + '). You can still scan using a USB/Bluetooth scanner or type below.';
                }
                setStatus('Camera unavailable — use USB/Bluetooth scanner, photo upload, or type below.', 'err');
            }
        }

        if (inputEl) {
            inputEl.value = String(initialValue || '');
            ['keydown', 'keyup', 'keypress'].forEach((t) => inputEl.addEventListener(t, (e) => e.stopPropagation()));
            inputEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    playBarcodeBeep();
                    commitScannedValue(inputEl.value, false);
                }
            });
        }

        if (toggleCamBtn) {
            toggleCamBtn.addEventListener('click', () => {
                if (stream) {
                    stopCamera();
                    setStatus('Camera paused. Click Start Camera, upload a photo, or use USB scanner.', '');
                } else {
                    startCamera(camSelectEl && !camSelectEl.hidden ? camSelectEl.value : '');
                }
            });
        }
        if (camSelectEl) {
            camSelectEl.addEventListener('change', () => {
                startCamera(camSelectEl.value);
            });
        }
        if (pickImgBtn && fileInputEl) {
            pickImgBtn.addEventListener('click', () => fileInputEl.click());
            fileInputEl.addEventListener('change', async () => {
                const file = fileInputEl.files && fileInputEl.files[0];
                fileInputEl.value = '';
                if (!file) return;
                const bd = await getBarcodeDetector();
                if (!bd) {
                    setStatus('Image barcode decoding requires Chromium BarcodeDetector support. Please use USB scanner or manual entry.', 'err');
                    return;
                }
                try {
                    setStatus('Decoding barcode from image...', '');
                    let source = null;
                    let bitmap = null;
                    if (typeof createImageBitmap === 'function') {
                        bitmap = await createImageBitmap(file);
                        source = bitmap;
                    } else {
                        const url = URL.createObjectURL(file);
                        source = await new Promise((res, rej) => {
                            const im = new Image();
                            im.onload = () => { URL.revokeObjectURL(url); res(im); };
                            im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image load failed')); };
                            im.src = url;
                        });
                    }
                    const codes = await bd.detect(source);
                    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
                    const hit = Array.isArray(codes) ? codes.find((c) => c && c.rawValue && String(c.rawValue).trim()) : null;
                    if (hit) {
                        commitScannedValue(hit.rawValue, true);
                    } else {
                        setStatus('No readable barcode found in that image. Try a clearer photo or crop closer.', 'err');
                    }
                } catch (err) {
                    setStatus('Could not decode image: ' + String(err && err.message ? err.message : err), 'err');
                }
            });
        }
        if (applyBtn) {
            applyBtn.addEventListener('click', () => {
                commitScannedValue(inputEl ? inputEl.value : '', false);
            });
        }
        if (openGenBtn && typeof onOpenGenerator === 'function') {
            openGenBtn.addEventListener('click', () => {
                const val = inputEl ? inputEl.value : initialValue;
                closeModal();
                onOpenGenerator(val);
            });
        }

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeModal();
        });
        card.querySelectorAll('[data-bs-act="close"]').forEach((btn) => btn.addEventListener('click', closeModal));
        const onModalKey = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                closeModal();
            }
        };
        window.addEventListener('keydown', onModalKey, true);

        const sessionApi = { close: closeModal };
        activeStockBarcodeModal = sessionApi;
        openPopover(wrap, true);
        startCamera('');
        requestAnimationFrame(() => {
            try { if (inputEl) inputEl.focus(); } catch (_) {}
        });
        return sessionApi;
    }

    function openStockBarcodeModal({ title, initialValue, serialEntries, activeId, onValueChange }) {
        closeActiveStockBarcodeModal();
        const wrap = makePopoverWrapper('tm-barcode-gen-wrapper', {
            inset: '0',
            width: '100vw',
            height: '100vh',
            left: '0',
            top: '0',
        });
        const sh = wrap.attachShadow({ mode: 'open' });
        const bcCss = BASE_CSS + `
            .bc-backdrop {
                position: fixed; inset: 0; width: 100vw; height: 100vh;
                display: flex; align-items: center; justify-content: center; padding: 18px;
                background: rgba(8, 10, 15, 0.8); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
            }
            .box.bc-dialog {
                width: 460px; max-width: calc(100vw - 28px); max-height: calc(100vh - 32px);
                display: flex; flex-direction: column; overflow: hidden;
                border: 1.5px solid var(--th-accent-border, rgba(245, 196, 81, 0.55));
                box-shadow: var(--th-shadow, 0 24px 60px rgba(0, 0, 0, 0.78));
            }
            .bc-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 11px 14px; background: var(--th-surface, #202025);
                border-bottom: 1px solid var(--th-line);
            }
            .bc-title-wrap { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
            .bc-title { font-size: 13px; font-weight: 700; color: var(--th-accent-text, #fde68a); }
            .bc-sub { font-size: 10.5px; color: var(--th-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .bc-body { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
            .bc-tabs { display: flex; flex-wrap: wrap; gap: 5px; }
            .bc-tabs[hidden] { display: none; }
            .bc-tab {
                padding: 4px 8px; border-radius: 6px; font-size: 10.5px; font-weight: 600;
                border: 1px solid var(--th-line); background: var(--th-input-bg); color: var(--th-muted); cursor: pointer;
                max-width: 190px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .bc-tab.active {
                background: var(--th-accent, #f5c451); color: var(--th-accent-fg, #141416);
                border-color: var(--th-accent, #f5c451);
            }
            .bc-input-row { display: flex; flex-direction: column; gap: 4px; }
            .bc-input-row label {
                font-size: 10.5px; font-weight: 600; color: var(--th-muted); text-transform: uppercase; letter-spacing: 0.04em;
            }
            .bc-input-wrap { display: flex; align-items: center; gap: 6px; }
            .bc-input-wrap input {
                flex: 1; min-width: 0; box-sizing: border-box; background: var(--th-input-bg); color: var(--th-text);
                border: 1px solid var(--th-accent-border); border-radius: 6px; padding: 7px 9px;
                font-family: ui-monospace, Menlo, monospace; font-size: 13px; font-weight: 600;
            }
            .bc-input-wrap input:focus { outline: none; border-color: var(--th-accent); box-shadow: 0 0 0 2px var(--th-accent-soft); }
            .bc-scan-btn {
                display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; height: 32px; padding: 0 9px;
                border-radius: 6px; border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.45));
                background: var(--th-accent-soft, rgba(245, 196, 81, 0.14)); color: var(--th-accent-text, #fde68a);
                font-size: 11px; font-weight: 600; cursor: pointer;
            }
            .bc-scan-btn:hover { filter: brightness(1.1); border-color: var(--th-accent, #f5c451); }
            .bc-card-stage {
                background: #ffffff;
                color: #000000;
                border: 1.5px solid #e4e4e7;
                border-radius: 9px;
                padding: 14px 16px 12px;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                gap: 6px;
                min-height: 132px;
                box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
            }
            .bc-card-label {
                font-size: 10px;
                font-weight: 800;
                text-transform: uppercase;
                letter-spacing: 0.06em;
                color: #52525b;
                text-align: center;
            }
            .bc-svg-host { width: 100%; display: flex; align-items: center; justify-content: center; }
            .bc-svg-host svg { display: block; width: 100%; max-width: 390px; height: auto; max-height: 108px; }
            .bc-empty-note {
                font-size: 12px; color: #71717a; text-align: center; padding: 14px 8px;
            }
            .bc-format-note { font-size: 10.5px; color: var(--th-muted); text-align: center; }
            .bc-foot {
                display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
                padding: 9px 14px; background: var(--th-surface, #202025); border-top: 1px solid var(--th-line);
            }
            .bc-foot-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-left: auto; }
        `;

        const entries = Array.isArray(serialEntries) && serialEntries.length > 0
            ? serialEntries.map((x) => Object.assign({}, x))
            : [{ id: 'single', label: title || 'Serial / SKU', value: String(initialValue || ''), onChange: onValueChange }];
        let currentEntry = entries.find((x) => x.id === activeId) || entries[0];

        const backdrop = document.createElement('div');
        backdrop.className = 'bc-backdrop';
        const card = document.createElement('div');
        card.className = 'box bc-dialog';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.innerHTML =
            '<div class="bc-head">' +
                '<div class="bc-title-wrap">' +
                    '<span class="bc-title">From Stock · Scannable Code 128 Barcode</span>' +
                    '<span class="bc-sub" data-bc-el="sub">' + escapeHtml(currentEntry.label || title || 'Serial / SKU') + '</span>' +
                '</div>' +
                '<button type="button" data-bc-act="close">&times;</button>' +
            '</div>' +
            '<div class="bc-body">' +
                '<div class="bc-tabs" data-bc-el="tabs" hidden></div>' +
                '<div class="bc-input-row">' +
                    '<label>Serial / SKU Text (Live Barcode)</label>' +
                    '<div class="bc-input-wrap">' +
                        '<input type="text" data-bc-el="input" placeholder="Enter serial number to generate barcode..." autocomplete="off" />' +
                        '<button type="button" class="bc-scan-btn" data-bc-act="scan-into" title="Scan barcode into this serial field">' + SCAN_ICON_SVG + '<span>Scan</span></button>' +
                    '</div>' +
                '</div>' +
                '<div class="bc-card-stage">' +
                    '<div class="bc-card-label" data-bc-el="card-label"></div>' +
                    '<div class="bc-svg-host" data-bc-el="svg-host"></div>' +
                    '<div class="bc-empty-note" data-bc-el="empty" hidden>Type a serial number above to generate a scannable Code 128 barcode.</div>' +
                '</div>' +
                '<div class="bc-format-note">Code 128 (Auto B/C) · High-contrast white card ready for handheld &amp; phone scanners.</div>' +
            '</div>' +
            '<div class="bc-foot">' +
                '<button type="button" data-bc-act="copy-png">Copy PNG</button>' +
                '<div class="bc-foot-actions">' +
                    '<button type="button" data-bc-act="dl-png">Save PNG</button>' +
                    '<button type="button" data-bc-act="print" class="primary">Print Label</button>' +
                '</div>' +
            '</div>';

        backdrop.appendChild(card);
        attachShadowCss(sh, bcCss);
        sh.appendChild(backdrop);

        themedBoxes.add(card);
        applyThemeToBox(card);

        const subEl = card.querySelector('[data-bc-el="sub"]');
        const tabsEl = card.querySelector('[data-bc-el="tabs"]');
        const inputEl = card.querySelector('[data-bc-el="input"]');
        const cardLabelEl = card.querySelector('[data-bc-el="card-label"]');
        const svgHostEl = card.querySelector('[data-bc-el="svg-host"]');
        const emptyEl = card.querySelector('[data-bc-el="empty"]');
        const copyPngBtn = card.querySelector('[data-bc-act="copy-png"]');
        const dlPngBtn = card.querySelector('[data-bc-act="dl-png"]');
        const printBtn = card.querySelector('[data-bc-act="print"]');

        function renderBarcodeStage() {
            const rawVal = inputEl ? inputEl.value : currentEntry.value;
            const clean = sanitizeCode128Text(rawVal);
            if (subEl) subEl.textContent = currentEntry.label || 'From Stock Serial';
            if (cardLabelEl) cardLabelEl.textContent = currentEntry.label || 'From Stock · Serial / SKU';
            const hasCode = Boolean(clean);
            if (copyPngBtn) copyPngBtn.disabled = !hasCode;
            if (dlPngBtn) dlPngBtn.disabled = !hasCode;
            if (printBtn) printBtn.disabled = !hasCode;

            if (!hasCode) {
                if (svgHostEl) svgHostEl.innerHTML = '';
                if (emptyEl) emptyEl.hidden = false;
                return;
            }
            if (emptyEl) emptyEl.hidden = true;
            if (svgHostEl) {
                svgHostEl.innerHTML = buildCode128Svg(clean, {
                    barHeight: 44,
                    quietModules: 10,
                    padTop: 4,
                    padBottom: 4,
                    showText: true,
                    fontSize: 10,
                });
            }
        }

        function renderTabs() {
            if (!tabsEl) return;
            if (entries.length <= 1) {
                tabsEl.hidden = true;
                tabsEl.innerHTML = '';
                return;
            }
            tabsEl.hidden = false;
            tabsEl.innerHTML = '';
            entries.forEach((entry) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'bc-tab' + (entry === currentEntry ? ' active' : '');
                btn.textContent = entry.shortLabel || entry.label || 'Serial';
                btn.title = entry.label + (entry.value ? ': ' + entry.value : '');
                btn.addEventListener('click', () => {
                    currentEntry = entry;
                    if (inputEl) inputEl.value = currentEntry.value || '';
                    renderTabs();
                    renderBarcodeStage();
                });
                tabsEl.appendChild(btn);
            });
        }

        const scanIntoBtn = card.querySelector('[data-bc-act="scan-into"]');
        if (inputEl) {
            inputEl.value = currentEntry.value || '';
            ['keydown', 'keyup', 'keypress'].forEach((t) => inputEl.addEventListener(t, (e) => e.stopPropagation()));
            inputEl.addEventListener('input', () => {
                currentEntry.value = inputEl.value;
                if (typeof currentEntry.onChange === 'function') currentEntry.onChange(inputEl.value);
                renderBarcodeStage();
            });
        }
        if (scanIntoBtn) {
            scanIntoBtn.addEventListener('click', () => {
                const targetEntry = currentEntry;
                const snapshotEntries = entries.map((x) => Object.assign({}, x));
                const snapshotTitle = title;
                closeModal();
                openStockBarcodeScannerModal({
                    title: targetEntry.label || snapshotTitle || 'From Stock · Scan Serial / SKU',
                    initialValue: targetEntry.value || '',
                    onScan: (code) => {
                        targetEntry.value = code;
                        if (typeof targetEntry.onChange === 'function') targetEntry.onChange(code);
                        const updated = snapshotEntries.map((x) => (x.id === targetEntry.id ? Object.assign({}, x, { value: code }) : x));
                        openStockBarcodeModal({
                            title: snapshotTitle,
                            serialEntries: updated,
                            activeId: targetEntry.id,
                        });
                    },
                    onOpenGenerator: () => {
                        openStockBarcodeModal({
                            title: snapshotTitle,
                            serialEntries: snapshotEntries,
                            activeId: targetEntry.id,
                        });
                    },
                });
            });
        }

        let closed = false;
        function closeModal() {
            if (closed) return;
            closed = true;
            window.removeEventListener('keydown', onModalKey, true);
            themedBoxes.delete(card);
            closePopoverWrapper(wrap);
            if (activeStockBarcodeModal === sessionApi) activeStockBarcodeModal = null;
        }

        if (copyPngBtn) {
            copyPngBtn.addEventListener('click', async () => {
                const clean = sanitizeCode128Text(inputEl ? inputEl.value : currentEntry.value);
                if (!clean) return;
                try {
                    const blob = await renderCode128PngBlob(clean, { label: currentEntry.label });
                    const copied = await copyPngBlobToClipboard(blob);
                    if (copied) showNotice('Barcode Copied', 'Copied Code 128 barcode PNG for ' + clean + '.');
                    else {
                        downloadBlobFile(blob, 'barcode-' + clean.replace(/[^\w-]/g, '_') + '.png');
                        showNotice('Barcode Saved', 'Clipboard blocked — downloaded barcode PNG instead.');
                    }
                } catch (err) {
                    showNotice('Barcode Error', String(err && err.message ? err.message : err));
                }
            });
        }

        if (dlPngBtn) {
            dlPngBtn.addEventListener('click', async () => {
                const clean = sanitizeCode128Text(inputEl ? inputEl.value : currentEntry.value);
                if (!clean) return;
                try {
                    const blob = await renderCode128PngBlob(clean, { label: currentEntry.label });
                    downloadBlobFile(blob, 'barcode-' + clean.replace(/[^\w-]/g, '_') + '.png');
                    showNotice('Barcode Saved', 'Downloaded barcode PNG for ' + clean + '.');
                } catch (err) {
                    showNotice('Barcode Error', String(err && err.message ? err.message : err));
                }
            });
        }

        if (printBtn) {
            printBtn.addEventListener('click', () => {
                const clean = sanitizeCode128Text(inputEl ? inputEl.value : currentEntry.value);
                if (!clean) return;
                const svg = buildCode128Svg(clean, { barHeight: 54, quietModules: 12, padTop: 6, padBottom: 6, showText: true, fontSize: 11 });
                const labelHtml =
                    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Barcode - ' + escapeHtml(clean) + '</title>' +
                    '<style>*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}@page{margin:10mm;}body{font-family:Arial,Helvetica,sans-serif;margin:0;padding:20px;display:flex;justify-content:center;align-items:flex-start;background:#fff;color:#000;}' +
                    '.lbl{border:1.5px solid #18181b;border-radius:6px;padding:12px 18px;text-align:center;max-width:420px;width:100%;}' +
                    '.lbl-title{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#52525b;margin-bottom:6px;}' +
                    '.lbl svg{width:100%;height:auto;max-height:140px;display:block;}</style></head><body>' +
                    '<div class="lbl"><div class="lbl-title">' + escapeHtml(currentEntry.label || 'From Stock Serial') + '</div>' + svg + '</div>' +
                    '</body></html>';
                openPrintableWindow(labelHtml, {
                    features: 'width=560,height=420',
                    autoPrint: true,
                    blockedMessage: 'Allow popups to print barcode label.',
                });
            });
        }

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeModal();
        });
        card.querySelectorAll('[data-bc-act="close"]').forEach((btn) => btn.addEventListener('click', closeModal));
        const onModalKey = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                closeModal();
            }
        };
        window.addEventListener('keydown', onModalKey, true);

        renderTabs();
        renderBarcodeStage();

        const sessionApi = { close: closeModal };
        activeStockBarcodeModal = sessionApi;
        openPopover(wrap, true);
        requestAnimationFrame(() => {
            try {
                if (inputEl && !sanitizeCode128Text(inputEl.value)) inputEl.focus();
            } catch (_) {}
        });
        return sessionApi;
    }

    function buildStockPanelHTML() {
        return '<div class="stock-build-panel" hidden>' +
            '<div class="stock-section-card">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Build Details · Stock Draft</span>' +
                    '<span class="panel-meta">From Stock</span>' +
                '</div>' +
                '<div class="stock-presets-bar">' +
                    '<select data-stock-el="preset-select" aria-label="Saved Build Kits"><option value="">Saved Build Kits / Presets...</option></select>' +
                    '<button type="button" data-stock-act="preset-load" title="Apply selected build kit to draft">Load</button>' +
                    '<button type="button" data-stock-act="preset-save" title="Save current parts and chassis as a reusable kit">Save Kit</button>' +
                    '<button type="button" data-stock-act="preset-del" title="Delete selected build kit">Del</button>' +
                '</div>' +
                '<div class="stock-preset-save-row" hidden>' +
                    '<input type="text" data-stock-el="preset-name" placeholder="Kit name (e.g. Budget Ryzen 5 Office Build)..." maxlength="80" />' +
                    '<button type="button" class="primary" data-stock-act="preset-confirm-save">Save</button>' +
                    '<button type="button" data-stock-act="preset-cancel-save">Cancel</button>' +
                '</div>' +
                '<div class="stock-form-grid">' +
                    '<div class="field-row">' +
                        '<label>Stock Build ID</label>' +
                        '<div class="stock-id-row">' +
                            '<input type="text" data-stock-key="ticketId" placeholder="STK-XXXX" />' +
                            '<button type="button" class="stock-id-gen-btn" data-stock-act="new-id" title="Generate new Stock ID">New ID</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="field-row"><label>Branch</label><select data-stock-key="branch"></select></div>' +
                    '<div class="field-row"><label>Built By / Tech</label><select data-stock-key="techAssigned"></select></div>' +
                    '<div class="field-row"><label>Build / Replacement Type</label><select data-stock-key="buildType"></select></div>' +
                    '<div class="field-row"><label>System / Chassis / Model</label><input type="text" data-stock-key="device" placeholder="e.g. Custom Ryzen 5 / Dell 7080" /></div>' +
                    '<div class="field-row">' +
                        '<label>System Serial / Asset Tag</label>' +
                        '<div class="stock-serial-row">' +
                            '<input type="text" data-stock-key="serial" placeholder="Serial or SKU" />' +
                            '<button type="button" class="scan-barcode-btn" data-stock-act="scan-system-serial" title="Scan barcode into System Serial (camera, photo, or USB scanner)" aria-label="Scan barcode into System Serial">' + SCAN_ICON_SVG + '<span>Scan</span></button>' +
                            '<button type="button" class="scan-barcode-btn" data-stock-act="barcode-system-serial" title="Generate scannable barcode from System Serial" aria-label="Generate barcode from System Serial">' + BARCODE_ICON_SVG + '<span>Barcode</span></button>' +
                        '</div>' +
                        '<div class="stock-inline-barcode" data-stock-el="system-barcode" hidden title="Click to enlarge scannable barcode"></div>' +
                    '</div>' +
                    '<div class="field-row full">' +
                        '<div class="stock-cost-label-row">' +
                            '<label>Build Value / Cost (Optional)</label>' +
                            '<span class="stock-cost-auto-tag" hidden>Synced to Actual Cost</span>' +
                            '<button type="button" class="stock-cost-sync-btn" data-stock-act="sync-cost" hidden title="Re-sync Build Value / Cost to the actual total parts cost">Custom · Sync Cost</button>' +
                        '</div>' +
                        '<input type="text" class="price-input" data-stock-key="price" placeholder="Auto-syncs to actual total cost (e.g. TT$ 4,500.00)" />' +
                    '</div>' +
                    '<div class="field-row full"><label>Build / Bench Notes</label><textarea rows="2" data-stock-key="description" placeholder="Parts pulled from stock, OS setup, burn-in tests..."></textarea></div>' +
                '</div>' +
            '</div>' +
            '<div class="panel-card" style="margin:0;">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Parts Pulled / Replaced (From Stock)</span>' +
                    '<div class="parts-head-actions">' +
                        '<button type="button" data-stock-act="all-barcodes" style="padding:3px 8px;font-size:11px;" title="View printable Code 128 barcodes for System + all Stock parts">Barcodes</button>' +
                        '<button type="button" data-stock-act="add-part" style="padding:3px 8px;font-size:11px;">+ Add Part</button>' +
                    '</div>' +
                '</div>' +
                '<div class="parts-editor-head has-scanner"><span>Part / Component</span><span>Serial / SKU</span><span style="text-align:center;">Qty</span><span style="text-align:right;">Price $</span><span style="text-align:right;">Extended $</span><span></span></div>' +
                '<div class="parts-editor-wrap stock-parts-list"></div>' +
                '<div class="parts-totals-bar stock-parts-totals"><span>0 items</span><span>Total: <strong>TT$ 0.00</strong></span></div>' +
            '</div>' +
            '<div class="stock-queue-card">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Stock Print Sheet Queue (3 Tickets / Page)</span>' +
                    '<span class="panel-meta stock-queue-meta">0 tickets · 0 pages</span>' +
                '</div>' +
                '<div class="stock-queue-actions">' +
                    '<button type="button" class="primary stock-add-btn" data-stock-act="add-to-sheet">+ Add to Stock Sheet</button>' +
                    '<button type="button" data-stock-act="new-blank">New Blank</button>' +
                    '<button type="button" data-stock-act="import-json" title="Import tickets from a Wizz JSON export">Import JSON</button>' +
                    '<button type="button" data-stock-act="open-report" title="Open live Chart.js JSON Report (http://127.0.0.1:' + DEFAULT_BRIDGE_PORT + '/report)">Report &#8599;</button>' +
                    '<button type="button" data-stock-act="clear-sheet">Clear Sheet</button>' +
                '</div>' +
                '<input type="file" data-stock-el="import-file" accept=".json,application/json" hidden />' +
                '<div class="stock-queue-search-row" hidden>' +
                    '<input type="search" data-stock-el="queue-search" placeholder="Filter queued tickets by Stock ID, chassis, serial, branch, or part..." />' +
                '</div>' +
                '<div class="stock-pages-list"></div>' +
            '</div>' +
        '</div>';
    }

    function buildStockGuardHTML() {
        return '<div class="modal-overlay stock-print-guard" hidden>' +
            '<div class="modal-card" role="dialog" aria-modal="true">' +
                '<div class="modal-head"><span class="modal-title">Include Active Stock Draft?</span></div>' +
                '<div class="modal-sub stock-guard-sub" style="padding-bottom:10px;"></div>' +
                '<div class="modal-foot">' +
                    '<button type="button" data-stock-guard="cancel">Cancel</button>' +
                    '<button type="button" data-stock-guard="queue-only">Queued Only</button>' +
                    '<button type="button" data-stock-guard="add-and-go" class="primary">Add Draft &amp; Continue</button>' +
                '</div>' +
            '</div>' +
        '</div>';
    }

    function renderPartsRowsEditor(containerEl, partsArr, onPartsChanged, options) {
        if (!containerEl) return;
        const opts = options || {};
        const enableBarcodeScanner = Boolean(opts.enableBarcodeScanner);
        const enableBarcodeGenerator = Boolean(opts.enableBarcodeGenerator);
        const hasSerialTools = enableBarcodeScanner || enableBarcodeGenerator;
        const onScanBarcode = typeof opts.onScanBarcode === 'function' ? opts.onScanBarcode : null;
        const onGenerateBarcode = typeof opts.onGenerateBarcode === 'function' ? opts.onGenerateBarcode : null;
        const list = sanitizeBuildParts(partsArr);
        if (list.length === 0) list.push({ part: '', serial: '', qty: '', price: '', extended: '' });
        containerEl.innerHTML = '';

        list.forEach((item, idx) => {
            const row = document.createElement('div');
            row.className = 'parts-editor-row' + (hasSerialTools ? ' has-scanner' : '');

            const extInp = document.createElement('input');
            extInp.type = 'text';
            extInp.className = 'parts-ext-input';
            extInp.readOnly = true;
            extInp.tabIndex = -1;
            extInp.placeholder = '0.00';
            extInp.title = 'Extended (Qty × Cost)';
            const initExt = computePartExtended(item.qty, item.price);
            extInp.value = Number.isFinite(initExt) ? initExt.toFixed(2) : (item.extended || '');

            const makeInput = (field, ph, val, extraClass, inputMode) => {
                const inp = document.createElement('input');
                inp.type = 'text';
                if (extraClass) inp.className = extraClass;
                if (inputMode) inp.inputMode = inputMode;
                inp.placeholder = ph;
                inp.value = val || '';
                inp.addEventListener('keydown', (e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' && enableBarcodeScanner && field === 'serial') {
                        e.preventDefault();
                        const allRows = containerEl.querySelectorAll('.parts-editor-row');
                        const nextRow = allRows[idx + 1];
                        if (nextRow) {
                            const nextSerial = nextRow.querySelectorAll('input')[1];
                            if (nextSerial) nextSerial.focus();
                            return;
                        }
                        if (inp.value.trim() || (list[idx] && list[idx].part && list[idx].part.trim())) {
                            const next = sanitizeBuildParts(list);
                            next.push({ part: '', serial: '', qty: '', price: '', extended: '' });
                            onPartsChanged(next);
                            renderPartsRowsEditor(containerEl, next, onPartsChanged, opts);
                            requestAnimationFrame(() => {
                                const updatedRows = containerEl.querySelectorAll('.parts-editor-row');
                                const lastRow = updatedRows[updatedRows.length - 1];
                                const targetSerial = lastRow ? lastRow.querySelectorAll('input')[1] : null;
                                if (targetSerial) targetSerial.focus();
                            });
                        }
                        return;
                    }
                    if (e.key === 'Enter' && (field === 'price' && idx === list.length - 1 || e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        const next = sanitizeBuildParts(list);
                        next.push({ part: '', serial: '', qty: '', price: '', extended: '' });
                        onPartsChanged(next);
                        renderPartsRowsEditor(containerEl, next, onPartsChanged, opts);
                        requestAnimationFrame(() => {
                            const rows = containerEl.querySelectorAll('.parts-editor-row input');
                            const target = rows[rows.length - 5];
                            if (target) target.focus();
                        });
                    }
                });
                ['keyup', 'keypress'].forEach((t) => inp.addEventListener(t, (e) => e.stopPropagation()));
                inp.addEventListener('input', () => {
                    list[idx][field] = inp.value;
                    if (field === 'qty' || field === 'price') {
                        const ext = computePartExtended(list[idx].qty, list[idx].price);
                        list[idx].extended = Number.isFinite(ext) ? ext.toFixed(2) : '';
                        extInp.value = list[idx].extended;
                    }
                    onPartsChanged(sanitizeBuildParts(list));
                });
                return inp;
            };

            const partInp = makeInput('part', 'e.g. 16GB DDR4 RAM / SSD', item.part);
            const serInp = makeInput('serial', 'Serial / SKU', item.serial);
            const qtyInp = makeInput('qty', '1', item.qty, 'parts-qty-input', 'decimal');
            const priceInp = makeInput('price', '0.00', item.price, 'parts-num-input', 'decimal');
            const rmBtn = document.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'parts-remove-btn';
            rmBtn.textContent = '×';
            rmBtn.title = 'Remove part row';
            rmBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const next = list.filter((_, i) => i !== idx);
                if (next.length === 0) next.push({ part: '', serial: '', qty: '', price: '', extended: '' });
                const clean = sanitizeBuildParts(next);
                onPartsChanged(clean);
                renderPartsRowsEditor(containerEl, clean, onPartsChanged, opts);
            });

            let serialCellEl = serInp;
            if (hasSerialTools) {
                const serWrap = document.createElement('div');
                serWrap.className = 'parts-serial-wrap';
                serWrap.appendChild(serInp);

                if (enableBarcodeScanner) {
                    const scanBtn = document.createElement('button');
                    scanBtn.type = 'button';
                    scanBtn.className = 'scan-barcode-btn';
                    scanBtn.innerHTML = SCAN_ICON_SVG;
                    scanBtn.title = 'Scan barcode into Part #' + (idx + 1) + ' Serial / SKU';
                    scanBtn.setAttribute('aria-label', 'Scan barcode into Part ' + (idx + 1) + ' Serial');
                    scanBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (onScanBarcode) {
                            onScanBarcode(idx, serInp);
                            return;
                        }
                        const partTitle = String(list[idx].part || '').trim() || ('Part #' + (idx + 1));
                        openStockBarcodeScannerModal({
                            title: 'From Stock · Scan ' + partTitle + ' Serial / SKU',
                            initialValue: serInp.value,
                            onScan: (code) => {
                                serInp.value = code;
                                list[idx].serial = code;
                                onPartsChanged(sanitizeBuildParts(list));
                            },
                        });
                    });
                    serWrap.appendChild(scanBtn);
                }

                if (enableBarcodeGenerator) {
                    const bcBtn = document.createElement('button');
                    bcBtn.type = 'button';
                    bcBtn.className = 'scan-barcode-btn';
                    bcBtn.innerHTML = BARCODE_ICON_SVG;
                    bcBtn.title = 'Generate scannable barcode for Part #' + (idx + 1) + ' Serial / SKU';
                    bcBtn.setAttribute('aria-label', 'Generate barcode for Part ' + (idx + 1) + ' Serial');
                    bcBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (onGenerateBarcode) {
                            onGenerateBarcode(idx, serInp);
                            return;
                        }
                        const partTitle = String(list[idx].part || '').trim() || ('Part #' + (idx + 1));
                        openStockBarcodeModal({
                            title: 'From Stock · ' + partTitle + ' Serial / SKU',
                            initialValue: serInp.value,
                            onValueChange: (code) => {
                                serInp.value = code;
                                list[idx].serial = code;
                                onPartsChanged(sanitizeBuildParts(list));
                            },
                        });
                    });
                    serWrap.appendChild(bcBtn);
                }

                serialCellEl = serWrap;
            }

            row.append(partInp, serialCellEl, qtyInp, priceInp, extInp, rmBtn);
            containerEl.appendChild(row);
        });
    }

    function renderEquipmentRowsEditor(containerEl, itemsArr, onItemsChanged, options) {
        if (!containerEl) return;
        const opts = options || {};
        const enableBarcodeScanner = Boolean(opts.enableBarcodeScanner);
        const onScanBarcode = typeof opts.onScanBarcode === 'function' ? opts.onScanBarcode : null;
        const list = sanitizeEquipmentItems(itemsArr);
        if (list.length === 0) {
            list.push(...createDefaultEquipmentItems());
        }
        containerEl.innerHTML = '';

        const countByKind = new Map();
        list.forEach((item) => {
            countByKind.set(item.kind, (countByKind.get(item.kind) || 0) + 1);
        });

        list.forEach((item, idx) => {
            const row = document.createElement('div');
            row.className = 'equip-editor-row' + (item.checked ? ' is-checked' : '');

            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'equip-check';
            cb.checked = Boolean(item.checked);
            cb.title = 'Include equipment row on Transfer Form';
            cb.addEventListener('click', (e) => e.stopPropagation());
            cb.addEventListener('change', () => {
                list[idx].checked = Boolean(cb.checked);
                row.classList.toggle('is-checked', list[idx].checked);
                onItemsChanged(list.map((r) => Object.assign({}, r)));
            });

            const kindSel = document.createElement('select');
            kindSel.title = 'Equipment type';
            EQUIPMENT_KINDS.forEach((k) => {
                const o = document.createElement('option');
                o.value = k.kind;
                o.textContent = k.shortLabel;
                kindSel.appendChild(o);
            });
            kindSel.value = item.kind;
            kindSel.addEventListener('click', (e) => e.stopPropagation());
            kindSel.addEventListener('change', () => {
                list[idx].kind = normalizeEquipmentKind(kindSel.value);
                onItemsChanged(list.map((r) => Object.assign({}, r)));
            });

            const modelInp = document.createElement('input');
            modelInp.type = 'text';
            modelInp.placeholder = 'Brand & Model #';
            modelInp.value = item.model || '';

            const serInp = document.createElement('input');
            serInp.type = 'text';
            serInp.placeholder = 'Serial No.';
            serInp.value = item.serial || '';

            [
                [modelInp, 'model'],
                [serInp, 'serial'],
            ].forEach(([inp, field]) => {
                ['keydown', 'keyup', 'keypress'].forEach((t) => inp.addEventListener(t, (e) => e.stopPropagation()));
                inp.addEventListener('input', () => {
                    list[idx][field] = inp.value;
                    if (inp.value.trim() && !list[idx].checked) {
                        list[idx].checked = true;
                        cb.checked = true;
                        row.classList.add('is-checked');
                    } else if (!inp.value.trim() && !list[idx].model.trim() && !list[idx].serial.trim() && list[idx].checked) {
                        list[idx].checked = false;
                        cb.checked = false;
                        row.classList.remove('is-checked');
                    }
                    onItemsChanged(list.map((r) => Object.assign({}, r)));
                });
            });

            let serialCellEl = serInp;
            if (enableBarcodeScanner) {
                const serWrap = document.createElement('div');
                serWrap.className = 'equip-serial-wrap';
                serWrap.appendChild(serInp);

                const scanBtn = document.createElement('button');
                scanBtn.type = 'button';
                scanBtn.className = 'scan-barcode-btn';
                scanBtn.innerHTML = SCAN_ICON_SVG;
                const kindMeta = EQUIPMENT_KINDS.find((k) => k.kind === item.kind) || EQUIPMENT_KINDS[4];
                scanBtn.title = 'Scan barcode into ' + kindMeta.shortLabel + ' Serial No.';
                scanBtn.setAttribute('aria-label', 'Scan barcode for ' + kindMeta.shortLabel);
                scanBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (onScanBarcode) {
                        onScanBarcode(idx, serInp);
                        return;
                    }
                    openStockBarcodeScannerModal({
                        title: 'Equipment · Scan ' + kindMeta.shortLabel + ' Serial No.',
                        initialValue: serInp.value,
                        onScan: (code) => {
                            serInp.value = code;
                            list[idx].serial = code;
                            if (code.trim() && !list[idx].checked) {
                                list[idx].checked = true;
                                cb.checked = true;
                                row.classList.add('is-checked');
                            }
                            onItemsChanged(list.map((r) => Object.assign({}, r)));
                        },
                    });
                });
                serWrap.appendChild(scanBtn);
                serialCellEl = serWrap;
            }

            const canRemove = list.length > EQUIPMENT_KINDS.length || (countByKind.get(item.kind) || 0) > 1;
            const rmBtn = document.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'equip-remove-btn';
            rmBtn.textContent = '×';
            rmBtn.title = canRemove ? 'Remove row' : 'Clear row';
            rmBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                let next;
                if (canRemove) {
                    next = list.filter((_, i) => i !== idx);
                } else {
                    next = list.map((r, i) => (i === idx ? Object.assign({}, r, { checked: false, model: '', serial: '' }) : r));
                }
                const clean = next.map((r) => Object.assign({}, r));
                onItemsChanged(clean);
                renderEquipmentRowsEditor(containerEl, clean, onItemsChanged, opts);
            });

            row.append(cb, kindSel, modelInp, serialCellEl, rmBtn);
            containerEl.appendChild(row);
        });
    }

    function notifyStockControllers(originCtrl) {
        activeStockControllers.forEach((ctrl) => {
            if (ctrl !== originCtrl && typeof ctrl.refreshFromStorage === 'function') {
                try { ctrl.refreshFromStorage(); } catch (_) {}
            }
        });
        if (buildPopoutSession && typeof buildPopoutSession.refreshChrome === 'function') {
            try { buildPopoutSession.refreshChrome(); } catch (_) {}
        }
    }

    function createStockController({ box, shadow, initialBranch = '', initialTech = 'Unassigned', onChanged }) {
        const myProfileTech = syncMyProfileNameFromDom() || getMyProfileName();
        const seededTech = (initialTech && initialTech !== 'Unassigned') ? initialTech : (myProfileTech || 'Unassigned');
        let stockBuildQueue = loadStockBuildQueue();
        let editingStockQueueId = null;
        let stockDraft = loadStockDraft() || createEmptyStockDraft({
            branch: initialBranch,
            techAssigned: seededTech,
        });
        if ((!stockDraft.techAssigned || stockDraft.techAssigned === 'Unassigned') && myProfileTech) {
            stockDraft.techAssigned = myProfileTech;
        }

        const stockPartsListEl = box.querySelector('.stock-parts-list');
        const stockPartsTotalsEl = box.querySelector('.stock-parts-totals');
        const stockPriceInputEl = box.querySelector('[data-stock-key="price"]');
        const stockCostAutoTagEl = box.querySelector('.stock-cost-auto-tag');
        const stockCostSyncBtnEl = box.querySelector('[data-stock-act="sync-cost"]');
        const stockQueueMetaEl = box.querySelector('.stock-queue-meta');
        const stockQueueSearchRow = box.querySelector('.stock-queue-search-row');
        const stockQueueSearchEl = box.querySelector('[data-stock-el="queue-search"]');
        const stockPagesListEl = box.querySelector('.stock-pages-list');
        const stockAddBtn = box.querySelector('[data-stock-act="add-to-sheet"]');
        const stockNewBlankBtn = box.querySelector('[data-stock-act="new-blank"]');
        const stockClearSheetBtn = box.querySelector('[data-stock-act="clear-sheet"]');
        const stockNewIdBtn = box.querySelector('[data-stock-act="new-id"]');
        const stockAddPartBtn = box.querySelector('[data-stock-act="add-part"]');
        const stockAllBarcodesBtn = box.querySelector('[data-stock-act="all-barcodes"]');
        const stockPresetSelectEl = box.querySelector('[data-stock-el="preset-select"]');
        const stockPresetLoadBtn = box.querySelector('[data-stock-act="preset-load"]');
        const stockPresetSaveBtn = box.querySelector('[data-stock-act="preset-save"]');
        const stockPresetDelBtn = box.querySelector('[data-stock-act="preset-del"]');
        const stockPresetSaveRow = box.querySelector('.stock-preset-save-row');
        const stockPresetNameEl = box.querySelector('[data-stock-el="preset-name"]');
        const stockPresetConfirmSaveBtn = box.querySelector('[data-stock-act="preset-confirm-save"]');
        const stockPresetCancelSaveBtn = box.querySelector('[data-stock-act="preset-cancel-save"]');
        const stockImportJsonBtn = box.querySelector('[data-stock-act="import-json"]');
        const stockImportFileEl = box.querySelector('[data-stock-el="import-file"]');
        const stockOpenReportBtn = box.querySelector('[data-stock-act="open-report"]');
        const stockGuardEl = box.querySelector('.stock-print-guard');
        const stockGuardSubEl = box.querySelector('.stock-guard-sub');
        const stockGuardCancelBtn = box.querySelector('[data-stock-guard="cancel"]');
        const stockGuardQueueOnlyBtn = box.querySelector('[data-stock-guard="queue-only"]');
        const stockGuardAddGoBtn = box.querySelector('[data-stock-guard="add-and-go"]');

        let stockPresets = loadLocalStockPresets();
        function renderPresetOptions(selectedId) {
            if (!stockPresetSelectEl) return;
            const prevVal = selectedId || stockPresetSelectEl.value || '';
            stockPresetSelectEl.innerHTML = '';
            const firstOpt = document.createElement('option');
            firstOpt.value = '';
            firstOpt.textContent = stockPresets.length ? ('Saved Build Kits (' + stockPresets.length + ')...') : 'No Saved Build Kits yet...';
            stockPresetSelectEl.appendChild(firstOpt);
            stockPresets.forEach((p) => {
                const o = document.createElement('option');
                o.value = p.id;
                const partLen = Array.isArray(p.parts) ? p.parts.length : 0;
                o.textContent = p.name + (partLen ? ' (' + partLen + 'p)' : '');
                stockPresetSelectEl.appendChild(o);
            });
            if (prevVal && stockPresets.some((p) => p.id === prevVal)) {
                stockPresetSelectEl.value = prevVal;
            }
        }
        renderPresetOptions();
        bridgeApiCall('GET', '/api/presets', null, 3000)
            .then((resp) => {
                if (resp && Array.isArray(resp.presets)) {
                    const merged = new Map();
                    stockPresets.forEach((p) => { if (p && p.id) merged.set(p.id, p); });
                    resp.presets.forEach((p) => { if (p && p.id) merged.set(p.id, p); });
                    stockPresets = Array.from(merged.values());
                    saveLocalStockPresets(stockPresets);
                    renderPresetOptions();
                }
            })
            .catch(() => {});

        function populateSelects() {
            const fillSelect = (sel, opts, placeholderOpt) => {
                if (!sel) return;
                sel.innerHTML = '';
                if (placeholderOpt) {
                    const o = document.createElement('option');
                    o.value = '';
                    o.textContent = placeholderOpt;
                    sel.appendChild(o);
                }
                opts.forEach((val) => {
                    const o = document.createElement('option');
                    o.value = val;
                    o.textContent = val;
                    sel.appendChild(o);
                });
            };
            fillSelect(box.querySelector('[data-stock-key="branch"]'), BRANCH_OPTIONS, 'Select branch...');
            fillSelect(box.querySelector('[data-stock-key="techAssigned"]'), TECHNICIAN_OPTIONS);
            fillSelect(box.querySelector('[data-stock-key="buildType"]'), STOCK_BUILD_TYPE_OPTIONS);
        }
        populateSelects();

        function updateCostSyncUi() {
            const totals = computeBuildPartsTotals(stockDraft.buildParts);
            const isCustom = Boolean(stockDraft.priceCustom);
            if (stockCostSyncBtnEl) stockCostSyncBtnEl.hidden = !isCustom;
            if (stockCostAutoTagEl) stockCostAutoTagEl.hidden = isCustom || !totals.hasAnyPrice;
            if (stockPartsTotalsEl) {
                const filledCount = sanitizeBuildParts(stockDraft.buildParts).filter((p) => p.part.trim() || p.serial.trim() || p.price.trim()).length;
                stockPartsTotalsEl.innerHTML =
                    '<span>' + filledCount + ' item' + (filledCount === 1 ? '' : 's') + ' · Actual Cost: TT$ ' + totals.actualSum.toFixed(2) + '</span>' +
                    '<span>Extended: <strong>TT$ ' + totals.extendedSum.toFixed(2) + '</strong></span>';
            }
        }

        function syncPriceToActualCost(forceReset) {
            if (forceReset) stockDraft.priceCustom = false;
            const totals = computeBuildPartsTotals(stockDraft.buildParts);
            if (!stockDraft.priceCustom) {
                stockDraft.price = totals.hasAnyPrice ? ('TT$ ' + totals.actualSum.toFixed(2)) : '';
                if (stockPriceInputEl && shadow.activeElement !== stockPriceInputEl) {
                    setElementValueSafely(stockPriceInputEl, stockDraft.price);
                }
            }
            updateCostSyncUi();
        }

        const stockSystemBarcodeEl = box.querySelector('[data-stock-el="system-barcode"]');
        let lastInlineBarcodeText = null;
        function refreshSystemInlineBarcode() {
            if (!stockSystemBarcodeEl) return;
            const clean = sanitizeCode128Text(stockDraft.serial || '');
            if (clean === lastInlineBarcodeText) return;
            lastInlineBarcodeText = clean;
            if (!clean) {
                stockSystemBarcodeEl.hidden = true;
                stockSystemBarcodeEl.innerHTML = '';
                return;
            }
            stockSystemBarcodeEl.innerHTML = buildCode128Svg(clean, {
                barHeight: 28,
                quietModules: 10,
                padTop: 2,
                padBottom: 2,
                showText: true,
                fontSize: 8.5,
            });
            stockSystemBarcodeEl.hidden = false;
        }

        function openStockDraftBarcodeViewer(targetId) {
            syncInputsToDraft();
            const serialInp = box.querySelector('[data-stock-key="serial"]');
            const entries = [
                {
                    id: 'system',
                    shortLabel: 'System Serial',
                    label: 'System Serial / Asset Tag' + (stockDraft.device ? ' · ' + stockDraft.device : ''),
                    value: String(stockDraft.serial || ''),
                    onChange: (nextVal) => {
                        stockDraft.serial = nextVal;
                        if (serialInp) setElementValueSafely(serialInp, nextVal);
                        refreshSystemInlineBarcode();
                        persistDraftAndSlot();
                        emitChange();
                    },
                },
            ];
            const parts = sanitizeBuildParts(stockDraft.buildParts);
            parts.forEach((p, idx) => {
                const pTitle = String(p.part || '').trim() || ('Part #' + (idx + 1));
                entries.push({
                    id: 'part-' + idx,
                    shortLabel: pTitle,
                    label: 'Part #' + (idx + 1) + ' (' + pTitle + ') Serial / SKU',
                    value: String(p.serial || ''),
                    onChange: (nextVal) => {
                        stockDraft.buildParts = sanitizeBuildParts(stockDraft.buildParts);
                        if (stockDraft.buildParts[idx]) stockDraft.buildParts[idx].serial = nextVal;
                        renderStockPartsEditor();
                        persistDraftAndSlot();
                        emitChange();
                    },
                });
            });
            openStockBarcodeModal({
                title: 'From Stock · Serial Barcode',
                serialEntries: entries,
                activeId: targetId || 'system',
            });
        }

        function renderStockPartsEditor() {
            renderPartsRowsEditor(stockPartsListEl, stockDraft.buildParts, (nextParts) => {
                stockDraft.buildParts = nextParts;
                syncPriceToActualCost(false);
                persistDraftAndSlot();
                emitChange();
            }, {
                enableBarcodeScanner: true,
                enableBarcodeGenerator: true,
                onScanBarcode: (idx, serInp) => {
                    syncInputsToDraft();
                    const partItem = sanitizeBuildParts(stockDraft.buildParts)[idx] || {};
                    const partTitle = String(partItem.part || '').trim() || ('Part #' + (idx + 1));
                    openStockBarcodeScannerModal({
                        title: 'From Stock · Scan ' + partTitle + ' Serial / SKU',
                        initialValue: serInp ? serInp.value : (partItem.serial || ''),
                        onScan: (code) => {
                            stockDraft.buildParts = sanitizeBuildParts(stockDraft.buildParts);
                            if (stockDraft.buildParts[idx]) stockDraft.buildParts[idx].serial = code;
                            if (serInp) serInp.value = code;
                            persistDraftAndSlot();
                            emitChange();
                        },
                        onOpenGenerator: (val) => {
                            if (val !== undefined) {
                                stockDraft.buildParts = sanitizeBuildParts(stockDraft.buildParts);
                                if (stockDraft.buildParts[idx]) stockDraft.buildParts[idx].serial = val;
                                if (serInp) serInp.value = val;
                                persistDraftAndSlot();
                                emitChange();
                            }
                            openStockDraftBarcodeViewer('part-' + idx);
                        },
                    });
                },
                onGenerateBarcode: (idx) => openStockDraftBarcodeViewer('part-' + idx),
            });
        }

        function applyDraftToDom() {
            syncPriceToActualCost(false);
            const keys = ['ticketId', 'branch', 'techAssigned', 'buildType', 'device', 'serial', 'price', 'description'];
            keys.forEach((k) => {
                const el = box.querySelector('[data-stock-key="' + k + '"]');
                if (!el || shadow.activeElement === el) return;
                setElementValueSafely(el, stockDraft[k] !== undefined ? stockDraft[k] : '');
            });
            refreshSystemInlineBarcode();
            renderStockPartsEditor();
            updateCostSyncUi();
        }

        function syncInputsToDraft() {
            box.querySelectorAll('[data-stock-key]').forEach((el) => {
                const k = el.getAttribute('data-stock-key');
                if (k) stockDraft[k] = el.value;
            });
        }

        let stockAutoLogTimer = null;
        let lastStockAutoDigest = '';
        function scheduleAutoStockLog(actionLabel = 'stock-draft', delayMs = 850) {
            if (stockAutoLogTimer) { clearTimeout(stockAutoLogTimer); stockAutoLogTimer = null; }
            stockAutoLogTimer = setTimeout(() => {
                stockAutoLogTimer = null;
                syncMyProfileNameFromDom();
                const draftSnap = Object.assign({}, createEmptyStockDraft(stockDraft), {
                    buildSource: 'stock',
                    ticketCategory: 'build',
                });
                if (!isStockDraftMeaningful(draftSnap)) return;
                const payload = buildRecordPayloadFromData(draftSnap, actionLabel);
                if (!shouldAutoLogRecord(payload)) return;
                const digest = JSON.stringify([
                    payload.recordKey,
                    payload.branch,
                    payload.techAssigned,
                    payload.loggedBy,
                    payload.buildType,
                    payload.device,
                    payload.serial,
                    payload.description,
                    payload.price,
                    payload.parts,
                ]);
                if (actionLabel === 'stock-draft' && digest === lastStockAutoDigest) return;
                lastStockAutoDigest = digest;
                logRecordsToBridge([draftSnap], actionLabel);
            }, delayMs);
        }

        function persistDraftAndSlot() {
            if (editingStockQueueId) {
                const idx = stockBuildQueue.findIndex((x) => x.queueId === editingStockQueueId);
                if (idx >= 0) {
                    stockBuildQueue[idx] = createEmptyStockDraft(stockDraft);
                    saveStockBuildQueue(stockBuildQueue);
                    renderQueueUi();
                }
            } else {
                saveStockDraft(stockDraft);
            }
            scheduleAutoStockLog('stock-draft', 850);
            notifyStockControllers(api);
        }

        let clearSheetArmedUntil = 0;
        let queueFilterQuery = '';
        if (stockQueueSearchEl) {
            ['keydown', 'keyup', 'keypress'].forEach((t) => stockQueueSearchEl.addEventListener(t, (e) => e.stopPropagation()));
            stockQueueSearchEl.addEventListener('input', () => {
                queueFilterQuery = String(stockQueueSearchEl.value || '').trim().toLowerCase();
                renderQueueUi();
            });
        }

        function matchesQueueFilter(item, query) {
            if (!query) return true;
            const hay = [
                item.ticketId,
                item.device,
                item.serial,
                item.branch,
                item.techAssigned,
                item.buildType,
                item.description,
                ...(Array.isArray(item.buildParts) ? item.buildParts.map((p) => (p.part || '') + ' ' + (p.serial || '')) : []),
            ].join(' ').toLowerCase();
            return hay.includes(query);
        }

        function renderQueueUi() {
            const pages = paginateStockTickets(stockBuildQueue, STOCK_TICKETS_PER_PAGE);
            const count = stockBuildQueue.length;
            const pageCount = pages.length;

            if (stockQueueMetaEl) {
                stockQueueMetaEl.textContent = count + ' ticket' + (count === 1 ? '' : 's') + ' · ' + pageCount + ' page' + (pageCount === 1 ? '' : 's') + ' (max 3/page)';
                stockQueueMetaEl.classList.toggle('ok', count > 0);
            }
            if (stockQueueSearchRow) {
                stockQueueSearchRow.hidden = count < 2;
                if (count < 2 && stockQueueSearchEl && stockQueueSearchEl.value) {
                    stockQueueSearchEl.value = '';
                    queueFilterQuery = '';
                }
            }
            if (stockAddBtn) {
                if (editingStockQueueId) {
                    stockAddBtn.textContent = '+ Save & Add Next Slot';
                } else {
                    const nextSlotNum = count + 1;
                    const nextPageNum = Math.ceil(nextSlotNum / STOCK_TICKETS_PER_PAGE);
                    const slotOnPage = ((nextSlotNum - 1) % STOCK_TICKETS_PER_PAGE) + 1;
                    stockAddBtn.textContent = '+ Add to Sheet (P' + nextPageNum + ' · #' + slotOnPage + '/3)';
                }
            }
            if (stockClearSheetBtn) stockClearSheetBtn.hidden = count === 0;
            if (!stockPagesListEl) return;
            stockPagesListEl.innerHTML = '';

            if (count === 0) {
                const empty = document.createElement('div');
                empty.className = 'stock-empty-msg';
                empty.textContent = 'No stock tickets queued yet. Fill the form above and click "+ Add to Sheet" to keep adding up to 3 tickets per page (4+ automatically create Page 2, Page 3, etc.), or click Print directly to print this draft.';
                stockPagesListEl.appendChild(empty);
                return;
            }

            let globalIdx = 0;
            let matchedCount = 0;
            pages.forEach((pageItems, pIdx) => {
                const pageBox = document.createElement('div');
                pageBox.className = 'stock-page-group';
                const pHead = document.createElement('div');
                pHead.className = 'stock-page-head';
                let pipsHtml = '<span class="stock-slot-pips" aria-hidden="true">';
                for (let s = 0; s < STOCK_TICKETS_PER_PAGE; s++) {
                    pipsHtml += '<span class="stock-slot-pip' + (s < pageItems.length ? ' filled' : '') + '"></span>';
                }
                pipsHtml += '</span>';
                pHead.innerHTML =
                    '<span>Page ' + (pIdx + 1) + ' (' + pageItems.length + ' / ' + STOCK_TICKETS_PER_PAGE + ' slots)</span>' +
                    '<span class="stock-page-head-right">' + pipsHtml + '<span>' + (pageItems.length === STOCK_TICKETS_PER_PAGE ? 'Full' : (STOCK_TICKETS_PER_PAGE - pageItems.length) + ' open') + '</span></span>';
                pageBox.appendChild(pHead);

                let visibleInPage = 0;
                pageItems.forEach((item) => {
                    const slotIdx = globalIdx++;
                    if (!matchesQueueFilter(item, queueFilterQuery)) return;
                    visibleInPage++;
                    matchedCount++;
                    const isEditing = editingStockQueueId === item.queueId;
                    const partsCount = sanitizeBuildParts(item.buildParts).filter((p) => p.part.trim() || p.serial.trim()).length;
                    const itemTotals = computeBuildPartsTotals(item.buildParts);
                    const costBadge = String(item.price || '').trim() || (itemTotals.hasAnyPrice ? ('TT$ ' + itemTotals.actualSum.toFixed(2)) : '');
                    const card = document.createElement('div');
                    card.className = 'stock-slot-item' + (isEditing ? ' editing' : '');

                    const titleTxt = '#' + (slotIdx + 1) + ' · ' + (item.device.trim() || item.buildType || 'Stock Build');
                    const subTxt = [
                        item.ticketId,
                        partsCount + ' part' + (partsCount === 1 ? '' : 's'),
                        costBadge,
                        item.branch || '',
                        item.techAssigned && item.techAssigned !== 'Unassigned' ? item.techAssigned : '',
                    ].filter(Boolean).join(' · ');

                    const isFirst = slotIdx === 0;
                    const isLast = slotIdx === count - 1;
                    card.innerHTML =
                        '<div class="stock-slot-info">' +
                            '<div class="stock-slot-main">' + escapeHtml(titleTxt) + (isEditing ? ' (Editing)' : '') + '</div>' +
                            '<div class="stock-slot-sub">' + escapeHtml(subTxt) + '</div>' +
                        '</div>' +
                        '<div class="stock-slot-btns">' +
                            (!queueFilterQuery && count > 1
                                ? '<button type="button" data-slot-act="up" title="Move slot up"' + (isFirst ? ' disabled' : '') + '>&uarr;</button>' +
                                  '<button type="button" data-slot-act="down" title="Move slot down"' + (isLast ? ' disabled' : '') + '>&darr;</button>'
                                : '') +
                            '<button type="button" data-slot-act="edit">' + (isEditing ? 'Done' : 'Edit') + '</button>' +
                            '<button type="button" data-slot-act="dup" title="Duplicate onto sheet">Dup</button>' +
                            '<button type="button" data-slot-act="del" title="Remove from sheet">&#10005;</button>' +
                        '</div>';

                    const upBtn = card.querySelector('[data-slot-act="up"]');
                    if (upBtn) {
                        upBtn.addEventListener('click', () => {
                            if (slotIdx <= 0) return;
                            const next = stockBuildQueue.slice();
                            const tmp = next[slotIdx - 1];
                            next[slotIdx - 1] = next[slotIdx];
                            next[slotIdx] = tmp;
                            stockBuildQueue = next;
                            saveStockBuildQueue(stockBuildQueue);
                            renderQueueUi();
                            emitChange();
                            notifyStockControllers(api);
                        });
                    }
                    const downBtn = card.querySelector('[data-slot-act="down"]');
                    if (downBtn) {
                        downBtn.addEventListener('click', () => {
                            if (slotIdx >= stockBuildQueue.length - 1) return;
                            const next = stockBuildQueue.slice();
                            const tmp = next[slotIdx + 1];
                            next[slotIdx + 1] = next[slotIdx];
                            next[slotIdx] = tmp;
                            stockBuildQueue = next;
                            saveStockBuildQueue(stockBuildQueue);
                            renderQueueUi();
                            emitChange();
                            notifyStockControllers(api);
                        });
                    }

                    card.querySelector('[data-slot-act="edit"]').addEventListener('click', () => {
                        if (isEditing) {
                            editingStockQueueId = null;
                            stockDraft = createEmptyStockDraft({
                                branch: stockDraft.branch,
                                techAssigned: stockDraft.techAssigned,
                            });
                            saveStockDraft(stockDraft);
                        } else {
                            editingStockQueueId = item.queueId;
                            stockDraft = createEmptyStockDraft(item);
                        }
                        applyDraftToDom();
                        renderQueueUi();
                        emitChange();
                        notifyStockControllers(api);
                    });

                    card.querySelector('[data-slot-act="dup"]').addEventListener('click', () => {
                        const clone = createEmptyStockDraft(Object.assign({}, item, {
                            queueId: 'sq-' + Math.random().toString(36).slice(2, 9),
                            ticketId: generateStockBuildId(),
                            createdAt: new Date().toISOString(),
                        }));
                        stockBuildQueue.push(clone);
                        saveStockBuildQueue(stockBuildQueue);
                        const clonePayload = Object.assign({}, clone, { buildSource: 'stock', ticketCategory: 'build' });
                        if (shouldAutoLogRecord(buildRecordPayloadFromData(clonePayload, 'stock-queued'))) {
                            logRecordsToBridge([clonePayload], 'stock-queued');
                        }
                        renderQueueUi();
                        emitChange();
                        notifyStockControllers(api);
                        const newPages = Math.ceil(stockBuildQueue.length / STOCK_TICKETS_PER_PAGE);
                        showNotice('Duplicated Slot', 'Added ' + clone.ticketId + ' to Sheet (' + stockBuildQueue.length + ' total · Page ' + newPages + ').');
                    });

                    card.querySelector('[data-slot-act="del"]').addEventListener('click', () => {
                        stockBuildQueue = stockBuildQueue.filter((x) => x.queueId !== item.queueId);
                        if (editingStockQueueId === item.queueId) editingStockQueueId = null;
                        saveStockBuildQueue(stockBuildQueue);
                        renderQueueUi();
                        emitChange();
                        notifyStockControllers(api);
                    });

                    pageBox.appendChild(card);
                });

                if (visibleInPage > 0) stockPagesListEl.appendChild(pageBox);
            });

            if (queueFilterQuery && matchedCount === 0) {
                const noMatch = document.createElement('div');
                noMatch.className = 'stock-empty-msg';
                noMatch.textContent = 'No queued stock tickets match "' + queueFilterQuery + '".';
                stockPagesListEl.appendChild(noMatch);
            }
        }

        function emitChange() {
            if (typeof onChanged === 'function') onChanged();
        }

        box.querySelectorAll('[data-stock-key]').forEach((el) => {
            ['keydown', 'keyup', 'keypress'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
            const onStockEdit = () => {
                const k = el.getAttribute('data-stock-key');
                if (!k) return;
                if (k === 'price') {
                    const totals = computeBuildPartsTotals(stockDraft.buildParts);
                    const autoFormatted = totals.hasAnyPrice ? ('TT$ ' + totals.actualSum.toFixed(2)) : '';
                    stockDraft.price = el.value;
                    stockDraft.priceCustom = el.value.trim() !== autoFormatted.trim();
                    updateCostSyncUi();
                } else {
                    stockDraft[k] = el.value;
                    if (k === 'serial') refreshSystemInlineBarcode();
                }
                persistDraftAndSlot();
                emitChange();
            };
            el.addEventListener('input', onStockEdit);
            el.addEventListener('change', onStockEdit);
        });

        if (stockCostSyncBtnEl) {
            stockCostSyncBtnEl.addEventListener('click', () => {
                syncPriceToActualCost(true);
                if (stockPriceInputEl) setElementValueSafely(stockPriceInputEl, stockDraft.price);
                persistDraftAndSlot();
                emitChange();
            });
        }

        if (stockNewIdBtn) {
            stockNewIdBtn.addEventListener('click', () => {
                stockDraft.ticketId = generateStockBuildId();
                applyDraftToDom();
                persistDraftAndSlot();
                emitChange();
            });
        }
        const stockScanSystemSerialBtn = box.querySelector('[data-stock-act="scan-system-serial"]');
        if (stockScanSystemSerialBtn) {
            stockScanSystemSerialBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                syncInputsToDraft();
                const serialInp = box.querySelector('[data-stock-key="serial"]');
                openStockBarcodeScannerModal({
                    title: 'From Stock · Scan System Serial / Asset Tag',
                    initialValue: serialInp ? serialInp.value : (stockDraft.serial || ''),
                    onScan: (code) => {
                        stockDraft.serial = code;
                        if (serialInp) setElementValueSafely(serialInp, code);
                        refreshSystemInlineBarcode();
                        persistDraftAndSlot();
                        emitChange();
                    },
                    onOpenGenerator: (val) => {
                        if (val !== undefined) {
                            stockDraft.serial = val;
                            if (serialInp) setElementValueSafely(serialInp, val);
                            refreshSystemInlineBarcode();
                            persistDraftAndSlot();
                            emitChange();
                        }
                        openStockDraftBarcodeViewer('system');
                    },
                });
            });
        }
        const stockBarcodeSystemSerialBtn = box.querySelector('[data-stock-act="barcode-system-serial"]');
        if (stockBarcodeSystemSerialBtn) {
            stockBarcodeSystemSerialBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openStockDraftBarcodeViewer('system');
            });
        }
        if (stockSystemBarcodeEl) {
            stockSystemBarcodeEl.addEventListener('click', (e) => {
                e.stopPropagation();
                openStockDraftBarcodeViewer('system');
            });
        }
        if (stockAddPartBtn) {
            stockAddPartBtn.addEventListener('click', () => {
                syncInputsToDraft();
                stockDraft.buildParts = sanitizeBuildParts(stockDraft.buildParts);
                stockDraft.buildParts.push({ part: '', serial: '', qty: '', price: '', extended: '' });
                renderStockPartsEditor();
                persistDraftAndSlot();
                requestAnimationFrame(() => {
                    const inputs = stockPartsListEl ? stockPartsListEl.querySelectorAll('.parts-editor-row input') : [];
                    if (inputs.length >= 5) inputs[inputs.length - 5].focus();
                });
            });
        }
        if (stockAllBarcodesBtn) {
            stockAllBarcodesBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openStockDraftBarcodeViewer('system');
            });
        }
        if (stockAddBtn) {
            stockAddBtn.addEventListener('click', () => {
                syncInputsToDraft();
                if (editingStockQueueId) {
                    const idx = stockBuildQueue.findIndex((x) => x.queueId === editingStockQueueId);
                    if (idx >= 0) {
                        stockBuildQueue[idx] = createEmptyStockDraft(stockDraft);
                        saveStockBuildQueue(stockBuildQueue);
                    }
                    editingStockQueueId = null;
                } else {
                    const entry = createEmptyStockDraft(Object.assign({}, stockDraft, {
                        queueId: 'sq-' + Math.random().toString(36).slice(2, 9),
                        ticketId: String(stockDraft.ticketId || '').trim() || generateStockBuildId(),
                        createdAt: new Date().toISOString(),
                    }));
                    stockBuildQueue.push(entry);
                    saveStockBuildQueue(stockBuildQueue);
                    const entryPayload = Object.assign({}, entry, { buildSource: 'stock', ticketCategory: 'build' });
                    if (shouldAutoLogRecord(buildRecordPayloadFromData(entryPayload, 'stock-queued'))) {
                        logRecordsToBridge([entryPayload], 'stock-queued');
                    }
                }
                const nextDefaultTech = stockDraft.techAssigned && stockDraft.techAssigned !== 'Unassigned'
                    ? stockDraft.techAssigned
                    : (getMyProfileName() || 'Unassigned');
                stockDraft = createEmptyStockDraft({
                    branch: stockDraft.branch,
                    techAssigned: nextDefaultTech,
                    buildType: stockDraft.buildType,
                });
                saveStockDraft(stockDraft);
                applyDraftToDom();
                renderQueueUi();
                emitChange();
                notifyStockControllers(api);
                const totalPages = Math.ceil(stockBuildQueue.length / STOCK_TICKETS_PER_PAGE);
                showNotice('Added to Stock Sheet', stockBuildQueue.length + ' ticket' + (stockBuildQueue.length === 1 ? '' : 's') + ' queued across ' + totalPages + ' page' + (totalPages === 1 ? '' : 's') + ' (3 per page).');
            });
        }
        if (stockNewBlankBtn) {
            stockNewBlankBtn.addEventListener('click', () => {
                editingStockQueueId = null;
                const nextDefaultTech = stockDraft.techAssigned && stockDraft.techAssigned !== 'Unassigned'
                    ? stockDraft.techAssigned
                    : (getMyProfileName() || 'Unassigned');
                stockDraft = createEmptyStockDraft({
                    branch: stockDraft.branch,
                    techAssigned: nextDefaultTech,
                });
                saveStockDraft(stockDraft);
                applyDraftToDom();
                renderQueueUi();
                emitChange();
                notifyStockControllers(api);
            });
        }
        if (stockClearSheetBtn) {
            stockClearSheetBtn.addEventListener('click', () => {
                const now = Date.now();
                if (now > clearSheetArmedUntil) {
                    clearSheetArmedUntil = now + 3500;
                    stockClearSheetBtn.textContent = 'Confirm Clear?';
                    setTimeout(() => {
                        if (Date.now() > clearSheetArmedUntil && stockClearSheetBtn) {
                            stockClearSheetBtn.textContent = 'Clear Sheet';
                        }
                    }, 3600);
                    return;
                }
                clearSheetArmedUntil = 0;
                stockClearSheetBtn.textContent = 'Clear Sheet';
                stockBuildQueue = [];
                editingStockQueueId = null;
                saveStockBuildQueue([]);
                renderQueueUi();
                emitChange();
                notifyStockControllers(api);
                showNotice('Stock Sheet Cleared', 'Removed all queued stock build tickets.');
            });
        }
        if (stockPresetNameEl) {
            ['keydown', 'keyup', 'keypress'].forEach((t) => stockPresetNameEl.addEventListener(t, (e) => e.stopPropagation()));
            stockPresetNameEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && stockPresetConfirmSaveBtn) {
                    e.preventDefault();
                    stockPresetConfirmSaveBtn.click();
                } else if (e.key === 'Escape' && stockPresetSaveRow) {
                    stockPresetSaveRow.hidden = true;
                }
            });
        }
        if (stockPresetSaveBtn && stockPresetSaveRow) {
            stockPresetSaveBtn.addEventListener('click', () => {
                syncInputsToDraft();
                stockPresetSaveRow.hidden = false;
                if (stockPresetNameEl) {
                    stockPresetNameEl.value = String(stockDraft.device || stockDraft.buildType || '').trim();
                    stockPresetNameEl.focus();
                    stockPresetNameEl.select();
                }
            });
        }
        if (stockPresetCancelSaveBtn && stockPresetSaveRow) {
            stockPresetCancelSaveBtn.addEventListener('click', () => {
                stockPresetSaveRow.hidden = true;
            });
        }
        if (stockPresetConfirmSaveBtn) {
            stockPresetConfirmSaveBtn.addEventListener('click', async () => {
                syncInputsToDraft();
                const name = String(stockPresetNameEl ? stockPresetNameEl.value : '').trim() || String(stockDraft.device || '').trim() || 'Build Kit';
                const parts = sanitizeBuildParts(stockDraft.buildParts).map((p) => ({
                    part: p.part,
                    serial: '',
                    qty: p.qty || '1',
                    price: p.price || '',
                    extended: p.extended || '',
                }));
                const newPreset = {
                    id: 'pre-' + Math.random().toString(36).slice(2, 10),
                    name,
                    mode: 'stock',
                    buildType: stockDraft.buildType || 'New Stock System Build',
                    branch: stockDraft.branch || '',
                    device: stockDraft.device || '',
                    description: stockDraft.description || '',
                    price: stockDraft.price || '',
                    priceCustom: Boolean(stockDraft.priceCustom),
                    parts,
                    createdAt: new Date().toISOString(),
                };
                stockPresets = [newPreset].concat(stockPresets.filter((x) => x.name.toLowerCase() !== name.toLowerCase()));
                saveLocalStockPresets(stockPresets);
                renderPresetOptions(newPreset.id);
                if (stockPresetSaveRow) stockPresetSaveRow.hidden = true;
                try {
                    const resp = await bridgeApiCall('POST', '/api/presets', newPreset, 4000);
                    if (resp && Array.isArray(resp.presets)) {
                        stockPresets = resp.presets;
                        saveLocalStockPresets(stockPresets);
                        renderPresetOptions((resp.preset && resp.preset.id) || newPreset.id);
                    }
                    showNotice('Saved Build Kit', '"' + name + '" saved locally and synced to bridge.');
                } catch (_) {
                    showNotice('Saved Build Kit', '"' + name + '" saved locally (start bridge for JSON sync).');
                }
            });
        }
        if (stockPresetLoadBtn && stockPresetSelectEl) {
            stockPresetLoadBtn.addEventListener('click', () => {
                const chosenId = stockPresetSelectEl.value;
                const kit = stockPresets.find((x) => x.id === chosenId);
                if (!kit) {
                    showNotice('Select a Kit', 'Choose a saved Build Kit from the dropdown first.');
                    return;
                }
                syncInputsToDraft();
                stockDraft = createEmptyStockDraft(Object.assign({}, stockDraft, {
                    branch: kit.branch || stockDraft.branch,
                    buildType: kit.buildType || stockDraft.buildType,
                    device: kit.device || stockDraft.device,
                    description: kit.description || stockDraft.description,
                    price: kit.price || '',
                    priceCustom: Boolean(kit.priceCustom),
                    buildParts: Array.isArray(kit.parts) && kit.parts.length ? kit.parts : [{ part: '', serial: '', qty: '', price: '', extended: '' }],
                }));
                applyDraftToDom();
                persistDraftAndSlot();
                emitChange();
                showNotice('Build Kit Loaded', 'Applied "' + kit.name + '" to active Stock draft.');
            });
        }
        if (stockPresetDelBtn && stockPresetSelectEl) {
            stockPresetDelBtn.addEventListener('click', async () => {
                const chosenId = stockPresetSelectEl.value;
                const kit = stockPresets.find((x) => x.id === chosenId);
                if (!kit) return;
                stockPresets = stockPresets.filter((x) => x.id !== chosenId);
                saveLocalStockPresets(stockPresets);
                renderPresetOptions('');
                bridgeApiCall('DELETE', '/api/presets?id=' + encodeURIComponent(chosenId), null, 3500).catch(() => {});
                showNotice('Deleted Build Kit', 'Removed "' + kit.name + '".');
            });
        }
        if (stockImportJsonBtn && stockImportFileEl) {
            stockImportJsonBtn.addEventListener('click', () => {
                stockImportFileEl.value = '';
                stockImportFileEl.click();
            });
            stockImportFileEl.addEventListener('change', () => {
                const file = stockImportFileEl.files && stockImportFileEl.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                    try {
                        const parsed = JSON.parse(String(reader.result || '{}'));
                        const importedList = Array.isArray(parsed)
                            ? parsed
                            : Array.isArray(parsed.tickets)
                            ? parsed.tickets
                            : Array.isArray(parsed.records)
                            ? parsed.records
                            : [parsed];
                        const validItems = importedList.filter((item) => item && typeof item === 'object');
                        if (!validItems.length) throw new Error('No ticket entries found in JSON file.');
                        if (validItems.length === 1 && stockBuildQueue.length === 0) {
                            const one = validItems[0];
                            stockDraft = createEmptyStockDraft(Object.assign({}, one, {
                                buildParts: one.buildParts || one.parts,
                                ticketId: one.ticketId || generateStockBuildId(),
                            }));
                            saveStockDraft(stockDraft);
                            applyDraftToDom();
                            renderQueueUi();
                            emitChange();
                            notifyStockControllers(api);
                            showNotice('JSON Imported', 'Loaded "' + (stockDraft.device || stockDraft.ticketId) + '" into active Stock draft.');
                            return;
                        }
                        let added = 0;
                        validItems.forEach((rawItem) => {
                            const entry = createEmptyStockDraft(Object.assign({}, rawItem, {
                                queueId: 'sq-' + Math.random().toString(36).slice(2, 9),
                                ticketId: String(rawItem.ticketId || '').trim() || generateStockBuildId(),
                                buildParts: rawItem.buildParts || rawItem.parts,
                                createdAt: rawItem.createdAt || new Date().toISOString(),
                            }));
                            stockBuildQueue.push(entry);
                            added += 1;
                        });
                        saveStockBuildQueue(stockBuildQueue);
                        renderQueueUi();
                        emitChange();
                        notifyStockControllers(api);
                        showNotice('JSON Imported', 'Queued ' + added + ' ticket' + (added === 1 ? '' : 's') + ' onto Stock Sheet.');
                    } catch (err) {
                        showNotice('Import Failed', String(err && err.message ? err.message : err));
                    }
                };
                reader.readAsText(file);
            });
        }
        if (stockOpenReportBtn) {
            stockOpenReportBtn.addEventListener('click', () => {
                openBridgeReportPage();
            });
        }

        let pendingStockAction = null;
        function resolveWithPrompt(actionFn) {
            syncInputsToDraft();
            const q = stockBuildQueue.slice();
            if (q.length === 0) {
                actionFn([createEmptyStockDraft(stockDraft)]);
                return;
            }
            const hasDraft = !editingStockQueueId && isStockDraftMeaningful(stockDraft);
            if (!hasDraft || !stockGuardEl || !stockGuardSubEl) {
                actionFn(q);
                return;
            }
            pendingStockAction = actionFn;
            const totalWithDraft = q.length + 1;
            const pagesWithDraft = Math.ceil(totalWithDraft / STOCK_TICKETS_PER_PAGE);
            const pagesWithout = Math.ceil(q.length / STOCK_TICKETS_PER_PAGE);
            stockGuardSubEl.textContent =
                'You have ' + q.length + ' stock ticket' + (q.length === 1 ? '' : 's') + ' queued (' + pagesWithout + ' page' + (pagesWithout === 1 ? '' : 's') + '), plus an un-queued draft (' + (stockDraft.device || stockDraft.ticketId) + ').';
            if (stockGuardQueueOnlyBtn) stockGuardQueueOnlyBtn.textContent = 'Queued Only (' + q.length + ' · ' + pagesWithout + 'p)';
            if (stockGuardAddGoBtn) stockGuardAddGoBtn.textContent = 'Add Draft & Continue (' + totalWithDraft + ' · ' + pagesWithDraft + 'p)';
            stockGuardEl.hidden = false;
        }

        if (stockGuardCancelBtn && stockGuardEl) {
            stockGuardCancelBtn.addEventListener('click', () => {
                pendingStockAction = null;
                stockGuardEl.hidden = true;
            });
        }
        if (stockGuardQueueOnlyBtn && stockGuardEl) {
            stockGuardQueueOnlyBtn.addEventListener('click', () => {
                const fn = pendingStockAction;
                pendingStockAction = null;
                stockGuardEl.hidden = true;
                if (typeof fn === 'function') fn(stockBuildQueue.slice());
            });
        }
        if (stockGuardAddGoBtn && stockGuardEl) {
            stockGuardAddGoBtn.addEventListener('click', () => {
                const fn = pendingStockAction;
                pendingStockAction = null;
                stockGuardEl.hidden = true;
                const entry = createEmptyStockDraft(Object.assign({}, stockDraft, {
                    queueId: 'sq-' + Math.random().toString(36).slice(2, 9),
                    ticketId: String(stockDraft.ticketId || '').trim() || generateStockBuildId(),
                    createdAt: new Date().toISOString(),
                }));
                stockBuildQueue.push(entry);
                saveStockBuildQueue(stockBuildQueue);
                stockDraft = createEmptyStockDraft({
                    branch: stockDraft.branch,
                    techAssigned: stockDraft.techAssigned,
                    buildType: stockDraft.buildType,
                });
                saveStockDraft(stockDraft);
                applyDraftToDom();
                renderQueueUi();
                emitChange();
                notifyStockControllers(api);
                if (typeof fn === 'function') fn(stockBuildQueue.slice());
            });
        }

        const api = {
            applyDraftToDom,
            renderQueueUi,
            seedDefaults: (branchVal, techVal) => {
                let changed = false;
                if (!stockDraft.branch && branchVal) { stockDraft.branch = branchVal; changed = true; }
                if ((!stockDraft.techAssigned || stockDraft.techAssigned === 'Unassigned') && techVal && techVal !== 'Unassigned') {
                    stockDraft.techAssigned = techVal;
                    changed = true;
                }
                if (changed) applyDraftToDom();
            },
            refreshFromStorage: () => {
                stockBuildQueue = loadStockBuildQueue();
                const storedDraft = loadStockDraft();
                if (!editingStockQueueId && storedDraft) {
                    stockDraft = createEmptyStockDraft(storedDraft);
                    applyDraftToDom();
                } else if (editingStockQueueId) {
                    const updatedItem = stockBuildQueue.find((x) => x.queueId === editingStockQueueId);
                    if (!updatedItem) editingStockQueueId = null;
                }
                renderQueueUi();
                emitChange();
            },
            getSummaryInfo: () => {
                syncInputsToDraft();
                const sysTitle = String(stockDraft.device || '').trim() || 'New Stock Build Draft';
                const qCount = stockBuildQueue.length;
                const pagesCount = Math.max(1, Math.ceil((qCount || 1) / STOCK_TICKETS_PER_PAGE));
                const filledParts = sanitizeBuildParts(stockDraft.buildParts).filter((p) => p.part.trim() || p.serial.trim()).length;
                const bits = [
                    stockDraft.buildType || 'Stock Build',
                    stockDraft.branch || '',
                    filledParts + ' part' + (filledParts === 1 ? '' : 's'),
                ].filter(Boolean);
                return {
                    ticketId: stockDraft.ticketId || 'STK',
                    sysTitle,
                    bits,
                    qCount,
                    pagesCount,
                    editingId: editingStockQueueId || '',
                };
            },
            getCurrentDraftData: () => {
                syncInputsToDraft();
                return Object.assign({}, createEmptyStockDraft(stockDraft), {
                    ticketCategory: 'build',
                    buildSource: 'stock',
                    _ticketType: 'Stock Build Ticket',
                });
            },
            isGuardOpen: () => Boolean(stockGuardEl && !stockGuardEl.hidden),
            closeGuard: () => { if (stockGuardEl) stockGuardEl.hidden = true; },
            handlePreview: () => resolveWithPrompt((items) => previewStockSheet(items)),
            handleExport: () => resolveWithPrompt((items) => {
                if (exportStockSheetJson(items)) {
                    const pages = paginateStockTickets(items, STOCK_TICKETS_PER_PAGE).length;
                    logRecordsToBridge(items.map((x) => Object.assign({}, x, { buildSource: 'stock', ticketCategory: 'build' })), 'stock-json');
                    showNotice('Exported Stock JSON', 'Downloaded ' + items.length + ' stock ticket(s) across ' + pages + ' page(s) and logged to JSON.');
                }
            }),
            handleSavePng: (presetOverride) => resolveWithPrompt(async (items) => {
                try {
                    const presetKey = presetOverride || getEffectiveStockPngPresetKey();
                    const pages = paginateStockTickets(items, STOCK_TICKETS_PER_PAGE);
                    for (let p = 0; p < pages.length; p++) {
                        const blob = await buildStockSheetImageBlob(items, presetKey, p);
                        downloadBlobFile(blob, 'wizz-stock-build-page-' + (p + 1) + '-of-' + pages.length + '.png');
                    }
                    logRecordsToBridge(items.map((x) => Object.assign({}, x, { buildSource: 'stock', ticketCategory: 'build' })), 'stock-png');
                    showNotice('PNG Saved', 'Downloaded ' + pages.length + ' Stock Sheet PNG' + (pages.length > 1 ? 's' : '') + '.');
                } catch (err) {
                    showNotice('PNG Export Failed', String(err && err.message ? err.message : err));
                }
            }),
            handlePrint: () => resolveWithPrompt((items) => {
                const pages = paginateStockTickets(items, STOCK_TICKETS_PER_PAGE).length;
                printStockSheet(items);
                logRecordsToBridge(items.map((x) => Object.assign({}, x, { buildSource: 'stock', ticketCategory: 'build' })), 'stock-print');
                showNotice('Printing Stock Sheet', 'Sent ' + items.length + ' stock ticket(s) on ' + pages + ' page(s) (3 per page) to printer.');
            }),
            destroy: () => {
                if (stockAutoLogTimer) { clearTimeout(stockAutoLogTimer); stockAutoLogTimer = null; }
                closeActiveStockBarcodeModal();
                activeStockControllers.delete(api);
            },
        };

        activeStockControllers.add(api);
        applyDraftToDom();
        renderQueueUi();
        return api;
    }

    function closeBuildPopout() {
        const session = buildPopoutSession;
        const wrapper = buildPopoutWrapper;
        buildPopoutWrapper = null;
        buildPopoutSession = null;
        if (session && session.box) themedBoxes.delete(session.box);
        if (session && typeof session.cleanup === 'function') {
            try { session.cleanup(); } catch (_) {}
        }
        if (wrapper) closePopoverWrapper(wrapper);
        document.querySelectorAll('#tm-build-wrapper').forEach((el) => {
            try { el.remove(); } catch (_) {}
        });
    }

    function ensureBuildPopout() {
        if (!document.body) return;
        if (buildPopoutWrapper && buildPopoutWrapper.isConnected && buildPopoutWrapper.parentElement === document.body && buildPopoutWrapper.shadowRoot) {
            return;
        }
        const domMatches = document.querySelectorAll('#tm-build-wrapper');
        if (buildPopoutWrapper && buildPopoutWrapper.isConnected && buildPopoutWrapper.shadowRoot) {
            if (domMatches.length > 1) {
                domMatches.forEach((el) => { if (el !== buildPopoutWrapper) el.remove(); });
            }
            if (buildPopoutWrapper.parentElement !== document.body) {
                document.body.appendChild(buildPopoutWrapper);
            }
            if (buildPopoutSession && typeof buildPopoutSession.reclamp === 'function') {
                buildPopoutSession.reclamp();
            }
            if (buildPopoutSession && buildPopoutSession.box) {
                applyThemeToBox(buildPopoutSession.box);
            }
            return;
        }

        if (domMatches.length || buildPopoutWrapper || buildPopoutSession) {
            closeBuildPopout();
        }

        let preferredBottom = loadBuildEdgeBottom();
        let isExpanded = loadBuildExpandedPref();

        const wrapper = makeFloatingWrapper('tm-build-wrapper', {
            top: 'auto',
            left: 'auto',
            right: '0px',
            bottom: Math.round(preferredBottom) + 'px',
        });
        const shadow = wrapper.attachShadow({ mode: 'open' });

        const box = document.createElement('div');
        box.className = 'box build-box' + (isExpanded ? '' : ' collapsed');
        box.innerHTML =
            '<button type="button" class="build-edge-handle" data-act="edge-toggle" aria-expanded="' + (isExpanded ? 'true' : 'false') + '" aria-label="' + (isExpanded ? 'Close Build Ticket' : 'Open Build Ticket') + '" title="' + (isExpanded ? 'Close Build Ticket (>) · Drag vertically · Double-click to reset (Alt+Shift+B)' : 'Open Build Ticket (<) · Drag vertically · Double-click to reset (Alt+Shift+B)') + '">' +
                '<span class="build-edge-chevron" aria-hidden="true">' +
                    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"></polyline></svg>' +
                '</span>' +
                '<span class="build-edge-label">STK</span>' +
                '<span class="build-edge-dots" aria-hidden="true"><span></span><span></span><span></span></span>' +
                '<span class="build-edge-badge" hidden>0</span>' +
            '</button>' +
            '<div class="build-drawer-content"' + (isExpanded ? '' : ' hidden') + '>' +
                '<div class="mini-bar">' +
                    '<div class="mini-info" title="Drag vertically · Double-click grip to reset (Alt+Shift+B)">' +
                        '<span class="drag-grip" aria-hidden="true">&#8942;&#8942;</span>' +
                        '<span class="mini-title">Build Ticket</span>' +
                        '<span class="ticket-id-badge">STK</span>' +
                        '<span class="mini-stock-pill">Stock</span>' +
                    '</div>' +
                    '<div class="mini-actions">' +
                        '<button type="button" data-act="toggle-pop" class="build-arrow-btn" aria-label="Close Build Ticket" title="Close Build Ticket (Alt+Shift+B)">' +
                            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"></polyline></svg>' +
                        '</button>' +
                    '</div>' +
                '</div>' +
                '<div class="popout-body">' +
                    '<div class="ticket-summary-strip">' +
                        '<div class="summary-main">' +
                            '<div class="summary-customer">FROM STOCK · New Stock Build Draft</div>' +
                            '<div class="summary-sub">Stock Build · 0 parts</div>' +
                        '</div>' +
                        '<div class="summary-badges">' +
                            '<span class="summary-tag transfer">Stock · 3/Pg</span>' +
                            '<span class="summary-tag summary-queue-tag">Draft Only</span>' +
                        '</div>' +
                    '</div>' +
                    '<div class="scroll-body">' +
                        buildStockPanelHTML() +
                    '</div>' +
                    '<div class="foot">' +
                        '<button type="button" data-act="preview">Preview</button>' +
                        '<button type="button" data-act="export">JSON</button>' +
                        '<button type="button" data-act="png">Save PNG</button>' +
                        '<button type="button" data-act="print" class="primary">Print Ticket</button>' +
                    '</div>' +
                '</div>' +
            '</div>' +
            buildStockGuardHTML();

        const stockPanelEl = box.querySelector('.stock-build-panel');
        if (stockPanelEl) stockPanelEl.hidden = false;

        themedBoxes.add(box);
        applyThemeToBox(box);

        const edgeHandle = box.querySelector('.build-edge-handle');
        const edgeBadge = box.querySelector('.build-edge-badge');
        const drawerContent = box.querySelector('.build-drawer-content');
        const miniBar = box.querySelector('.mini-bar');
        const dragGrip = box.querySelector('.drag-grip');
        const badgeEl = box.querySelector('.ticket-id-badge');
        const miniStockPill = box.querySelector('.mini-stock-pill');
        const toggleBtn = box.querySelector('[data-act="toggle-pop"]');
        const summaryCustomerEl = box.querySelector('.summary-customer');
        const summarySubEl = box.querySelector('.summary-sub');
        const summaryQueueTag = box.querySelector('.summary-queue-tag');
        const footPreviewBtn = box.querySelector('[data-act="preview"]');
        const footPrintBtn = box.querySelector('[data-act="print"]');

        function applyBuildEdgeBottom(nextBottom, persist) {
            const clamped = clampBuildEdgeBottom(nextBottom, box);
            if (persist) preferredBottom = clamped;
            applyFloatingWrapperStyles(wrapper, {
                top: 'auto',
                left: 'auto',
                right: '0px',
                bottom: Math.round(clamped) + 'px',
            });
            return clamped;
        }

        function setExpanded(expanded) {
            isExpanded = Boolean(expanded);
            if (isExpanded && transferPopoutSession && typeof transferPopoutSession.isExpanded === 'function' && transferPopoutSession.isExpanded()) {
                transferPopoutSession.setExpanded(false);
            }
            box.classList.toggle('collapsed', !isExpanded);
            if (drawerContent) drawerContent.hidden = !isExpanded;
            if (edgeHandle) {
                edgeHandle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
                edgeHandle.setAttribute('aria-label', isExpanded ? 'Close Build Ticket' : 'Open Build Ticket');
                edgeHandle.setAttribute('title', isExpanded
                    ? 'Close Build Ticket (>) · Drag vertically · Double-click to reset (Alt+Shift+B)'
                    : 'Open Build Ticket (<) · Drag vertically · Double-click to reset (Alt+Shift+B)');
            }
            saveBuildExpandedPref(isExpanded);
            requestAnimationFrame(() => applyBuildEdgeBottom(preferredBottom, false));
        }

        let stockCtrl = null;
        function refreshChrome() {
            if (!stockCtrl) return;
            const info = stockCtrl.getSummaryInfo();
            if (badgeEl) badgeEl.textContent = info.ticketId;
            if (edgeBadge) {
                edgeBadge.textContent = String(info.qCount);
                edgeBadge.hidden = info.qCount <= 0;
            }
            if (miniStockPill) {
                miniStockPill.textContent = info.qCount > 0 ? info.qCount + 'q · ' + info.pagesCount + 'p' : 'Stock';
                miniStockPill.classList.toggle('ok', info.qCount > 0);
            }
            if (summaryCustomerEl) summaryCustomerEl.textContent = 'FROM STOCK · ' + info.sysTitle;
            if (summarySubEl) summarySubEl.textContent = info.bits.join(' · ');
            if (summaryQueueTag) {
                summaryQueueTag.textContent = info.qCount > 0 ? info.qCount + ' Queued · ' + info.pagesCount + 'p' : 'Draft Only';
                summaryQueueTag.classList.toggle('ok', info.qCount > 0);
            }
            if (footPreviewBtn) footPreviewBtn.textContent = info.qCount > 0 ? 'Preview (' + info.qCount + ')' : 'Preview';
            if (footPrintBtn) footPrintBtn.textContent = info.qCount > 0 ? 'Print (' + info.qCount + ' · ' + info.pagesCount + 'p)' : 'Print Ticket';
        }

        stockCtrl = createStockController({
            box,
            shadow,
            onChanged: refreshChrome,
        });
        refreshChrome();

        let suppressClickUntil = 0;
        let dragState = null;

        function bindVerticalDrag(targetEl, ignoreSelector) {
            targetEl.addEventListener('pointerdown', (e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (ignoreSelector && e.target && e.target.closest && e.target.closest(ignoreSelector)) return;
                const currentRenderedBottom = parseFloat(wrapper.style.bottom);
                const startBottom = Number.isFinite(currentRenderedBottom) ? currentRenderedBottom : preferredBottom;
                dragState = {
                    el: targetEl,
                    pointerId: e.pointerId,
                    startY: e.clientY,
                    origBottom: startBottom,
                    lastBottom: startBottom,
                    moved: false,
                };
                targetEl.classList.add('dragging');
                try { targetEl.setPointerCapture(e.pointerId); } catch (_) {}
            });
            targetEl.addEventListener('pointermove', (e) => {
                if (!dragState || dragState.el !== targetEl || e.pointerId !== dragState.pointerId) return;
                const dy = e.clientY - dragState.startY;
                if (!dragState.moved && Math.abs(dy) < 5) return;
                dragState.moved = true;
                dragState.lastBottom = applyBuildEdgeBottom(dragState.origBottom - dy, true);
            });
            const finishDrag = (e) => {
                if (!dragState || dragState.el !== targetEl || (e && e.pointerId !== undefined && e.pointerId !== dragState.pointerId)) return;
                const moved = dragState.moved;
                const finalBottom = dragState.lastBottom;
                try { targetEl.releasePointerCapture(dragState.pointerId); } catch (_) {}
                dragState = null;
                targetEl.classList.remove('dragging');
                if (moved) {
                    suppressClickUntil = performance.now() + 180;
                    preferredBottom = finalBottom;
                    saveBuildEdgeBottom(preferredBottom);
                }
            };
            targetEl.addEventListener('pointerup', finishDrag);
            targetEl.addEventListener('pointercancel', finishDrag);
        }

        bindVerticalDrag(edgeHandle, null);
        bindVerticalDrag(miniBar, '.mini-actions, button');

        const resetEdgePos = (e) => {
            e.stopPropagation();
            preferredBottom = DEFAULT_BUILD_EDGE_BOTTOM;
            applyBuildEdgeBottom(preferredBottom, true);
            saveBuildEdgeBottom(preferredBottom);
        };
        dragGrip.addEventListener('dblclick', resetEdgePos);
        edgeHandle.addEventListener('dblclick', resetEdgePos);

        edgeHandle.addEventListener('click', (e) => {
            e.stopPropagation();
            if (performance.now() < suppressClickUntil) return;
            setExpanded(!isExpanded);
        });
        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setExpanded(false);
        });

        box.querySelector('[data-act="preview"]').addEventListener('click', () => stockCtrl.handlePreview());
        box.querySelector('[data-act="export"]').addEventListener('click', () => stockCtrl.handleExport());
        box.querySelector('[data-act="png"]').addEventListener('click', () => stockCtrl.handleSavePng());
        box.querySelector('[data-act="print"]').addEventListener('click', () => stockCtrl.handlePrint());

        const onWindowResize = () => applyBuildEdgeBottom(preferredBottom, false);
        const onWindowKeydown = (e) => {
            if (e.key === 'Escape' && stockCtrl && stockCtrl.isGuardOpen()) {
                stockCtrl.closeGuard();
            }
        };
        window.addEventListener('resize', onWindowResize);
        window.addEventListener('keydown', onWindowKeydown);

        buildPopoutSession = {
            box,
            refreshChrome,
            reclamp: () => requestAnimationFrame(() => applyBuildEdgeBottom(preferredBottom, false)),
            toggle: () => setExpanded(!isExpanded),
            isExpanded: () => isExpanded,
            setExpanded,
            cleanup: () => {
                if (stockCtrl) stockCtrl.destroy();
                window.removeEventListener('resize', onWindowResize);
                window.removeEventListener('keydown', onWindowKeydown);
            },
        };

        attachShadowCss(shadow, POPOUT_COMMON_CSS);
        shadow.appendChild(box);
        document.body.appendChild(wrapper);
        buildPopoutWrapper = wrapper;
        requestAnimationFrame(() => applyBuildEdgeBottom(preferredBottom, false));
    }

    // ============================================================ SECTION 8B: Standalone Transfer Form Edge Drawer (Outside Ticket)
    function generateTransferStandaloneId() {
        return 'TRF-' + String(Math.floor(1000 + Math.random() * 9000));
    }

    function createStandaloneTransferDraft(overrides) {
        const o = overrides || {};
        const myProfileTech = syncMyProfileNameFromDom() || getMyProfileName();
        const defaultStore = syncAssignedStoreFromDom();
        const seededTech = (o.techAssigned && o.techAssigned !== 'Unassigned')
            ? String(o.techAssigned)
            : (myProfileTech || 'Unassigned');
        const rawBranch = normalizeBranchName(String(o.branch || '')) || String(o.branch || '').trim();
        const uid = String(o._draftUid || '').trim() || ('TRF-' + Date.now().toString(36).toUpperCase());
        const seededCategory = String(o.category || CATEGORY_OPTIONS[0]);
        const seededDevice = String(o.device || '');
        const seededSerial = String(o.serial || '');
        let equipmentItems;
        if (Array.isArray(o.equipmentItems) && o.equipmentItems.length > 0) {
            equipmentItems = sanitizeEquipmentItems(o.equipmentItems);
        } else if (seededDevice.trim() || seededSerial.trim()) {
            const detectedKind = detectScanEquipmentKind({ category: seededCategory, device: seededDevice, subject: '' });
            equipmentItems = createDefaultEquipmentItems().map((row) =>
                row.kind === detectedKind
                    ? { kind: row.kind, checked: true, model: seededDevice, serial: seededSerial }
                    : row
            );
        } else {
            equipmentItems = createDefaultEquipmentItems();
        }
        const eqSummary = summarizeEquipmentItems(equipmentItems);
        return {
            _draftUid: uid,
            ticketId: o.ticketId !== undefined ? String(o.ticketId) : '',
            customer: String(o.customer || ''),
            phone: String(o.phone || ''),
            email: String(o.email || ''),
            branch: rawBranch || defaultStore,
            toBranch: String(o.toBranch || ''),
            sentToTechnician: String(o.sentToTechnician || 'Unassigned'),
            techAssigned: seededTech,
            category: seededCategory,
            device: eqSummary.deviceSummary || seededDevice,
            serial: eqSummary.serialSummary || seededSerial,
            equipmentItems,
            accessories: String(o.accessories || ''),
            invoice: String(o.invoice || ''),
            warranty: Boolean(o.warranty),
            priority: String(o.priority || 'Medium'),
            price: String(o.price || ''),
            diagnosticFee: String(o.diagnosticFee || ''),
            serviceCharge: String(o.serviceCharge || ''),
            diagnosticFeePaid: normalizeTriCheckState(o.diagnosticFeePaid),
            itemChecked: normalizeTriCheckState(o.itemChecked) || 'blank',
            transferToServiceCenter: normalizeTriCheckState(o.transferToServiceCenter) || 'yes',
            chargeNote: String(o.chargeNote || ''),
            description: String(o.description || ''),
            workDone: String(o.workDone || ''),
            buildParts: sanitizeBuildParts(
                Array.isArray(o.buildParts) && o.buildParts.length
                    ? o.buildParts
                    : [{ part: '', serial: '', qty: '', price: '', extended: '' }]
            ),
            disclaimers: Array.isArray(o.disclaimers) ? o.disclaimers.slice() : ['general'],
        };
    }

    function loadStandaloneTransferDraft() {
        try {
            const raw = localStorage.getItem(TRANSFER_STANDALONE_DRAFT_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                if (typeof parsed.ticketId === 'string' && /^TRF-\d{4}$/.test(parsed.ticketId.trim())) {
                    parsed.ticketId = '';
                }
                return createStandaloneTransferDraft(parsed);
            }
        } catch (_) {}
        return null;
    }

    function saveStandaloneTransferDraft(draft) {
        try {
            localStorage.setItem(TRANSFER_STANDALONE_DRAFT_KEY, JSON.stringify(createStandaloneTransferDraft(draft)));
        } catch (_) {}
    }

    function loadTransferEdgeBottom() {
        try {
            const raw = localStorage.getItem(TRANSFER_EDGE_POS_KEY);
            if (!raw) return DEFAULT_TRANSFER_EDGE_BOTTOM;
            const parsed = JSON.parse(raw);
            const bottom = Number(parsed && parsed.bottom);
            if (Number.isFinite(bottom)) return bottom;
        } catch (_) {}
        return DEFAULT_TRANSFER_EDGE_BOTTOM;
    }

    function saveTransferEdgeBottom(bottom) {
        try {
            localStorage.setItem(TRANSFER_EDGE_POS_KEY, JSON.stringify({ bottom: Math.round(bottom) }));
        } catch (_) {}
    }

    function loadTransferExpandedPref() {
        try {
            return localStorage.getItem(TRANSFER_EXPANDED_KEY) === 'true';
        } catch (_) {
            return false;
        }
    }

    function saveTransferExpandedPref(expanded) {
        try {
            localStorage.setItem(TRANSFER_EXPANDED_KEY, expanded ? 'true' : 'false');
        } catch (_) {}
    }

    function buildTransferDrawerBodyHTML() {
        const makeOpts = (arr, placeholder) =>
            (placeholder ? '<option value="">' + escapeHtml(placeholder) + '</option>' : '') +
            arr.map((v) => '<option value="' + escapeHtml(v) + '">' + escapeHtml(v) + '</option>').join('');

        return '<div class="stock-build-panel transfer-drawer-panel">' +
            '<div class="transfer-attn-banner is-empty" data-trf-el="attn-banner">' +
                '<span data-trf-el="attn-text">ATTN: Set Sent To Tech or Destination Branch</span>' +
                '<button type="button" data-trf-act="reset-draft" style="padding:2px 8px;font-size:10.5px;min-height:22px;">Clear / New</button>' +
            '</div>' +
            '<div class="stock-section-card">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Routing &amp; Customer Info</span>' +
                    '<span class="panel-meta">Service / Repair Form</span>' +
                '</div>' +
                '<div class="stock-form-grid">' +
                    '<div class="field-row">' +
                        '<label>Transaction / Form ID (RMS)</label>' +
                        '<input type="text" data-trf-key="ticketId" placeholder="Leave blank (from RMS)" />' +
                    '</div>' +
                    '<div class="field-row"><label>Customer Name</label><input type="text" data-trf-key="customer" placeholder="Walk-in / Internal Transfer" /></div>' +
                    '<div class="field-row"><label>Contact Number (C)</label><input type="text" data-trf-key="phone" placeholder="868-000-0000" /></div>' +
                    '<div class="field-row"><label>Email (Optional)</label><input type="text" data-trf-key="email" placeholder="customer@example.com" /></div>' +
                    '<div class="field-row">' +
                        '<div class="field-label-row"><label>From Branch</label><button type="button" class="swap-btn" data-trf-act="swap-branches" title="Swap From &amp; To branches">&#8644; Swap</button></div>' +
                        '<select data-trf-key="branch">' + makeOpts(BRANCH_OPTIONS, 'Select branch...') + '</select>' +
                    '</div>' +
                    '<div class="field-row"><label>Transfer To Branch</label><select data-trf-key="toBranch">' + makeOpts(BRANCH_OPTIONS, 'None (same branch)') + '</select></div>' +
                    '<div class="field-row"><label>Sent To Technician (ATTN Rail)</label><select data-trf-key="sentToTechnician">' + makeOpts(TECHNICIAN_OPTIONS) + '</select></div>' +
                    '<div class="field-row"><label>Prepared / Assigned Tech</label><select data-trf-key="techAssigned">' + makeOpts(TECHNICIAN_OPTIONS) + '</select></div>' +
                '</div>' +
            '</div>' +
            '<div class="stock-section-card">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Equipment Received</span>' +
                    '<button type="button" data-trf-act="add-equip" style="padding:3px 8px;font-size:11px;">+ Add Row</button>' +
                '</div>' +
                '<div class="equip-editor-head"><span style="text-align:center;">&#10003;</span><span>Type</span><span>Brand &amp; Model #</span><span>Serial No.</span><span></span></div>' +
                '<div class="equip-editor-wrap" data-trf-el="equipment-list"></div>' +
            '</div>' +
            '<div class="stock-section-card">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Invoice, Warranty &amp; Notes</span>' +
                    '<span class="panel-meta">Scan_0005 Layout</span>' +
                '</div>' +
                '<div class="stock-form-grid">' +
                    '<div class="field-row"><label>Category</label><select data-trf-key="category">' + makeOpts(CATEGORY_OPTIONS) + '</select></div>' +
                    '<div class="field-row"><label>Accessories Included</label><input type="text" data-trf-key="accessories" placeholder="Charger, bag, cables..." /></div>' +
                    '<div class="field-row"><label>Invoice No.</label><input type="text" data-trf-key="invoice" placeholder="INV-..." /></div>' +
                    '<div class="field-row switch-row">' +
                        '<div class="switch-label-wrap"><label>Under Warranty</label></div>' +
                        '<button type="button" class="switch-btn" data-trf-act="toggle-warranty" aria-pressed="false">' +
                            '<span class="switch-state" data-trf-el="warranty-state">No</span>' +
                            '<span class="switch-track"><span class="switch-thumb"></span></span>' +
                        '</button>' +
                    '</div>' +
                    '<div class="tri-check-row">' +
                        '<span class="tri-check-label">Diagnostic-Fee Paid (Non-Refundable)</span>' +
                        '<div class="tri-check-group" role="radiogroup" aria-label="Diagnostic-Fee Paid" data-trf-tri="diagnosticFeePaid">' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="yes">Yes</button>' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="no">No</button>' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="blank">Blank</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="tri-check-row">' +
                        '<span class="tri-check-label">Item Checked</span>' +
                        '<div class="tri-check-group" role="radiogroup" aria-label="Item Checked" data-trf-tri="itemChecked">' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="yes">Yes</button>' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="no">No</button>' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="blank">Blank</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="tri-check-row">' +
                        '<span class="tri-check-label">Transfer to Service Center</span>' +
                        '<div class="tri-check-group" role="radiogroup" aria-label="Transfer to Service Center" data-trf-tri="transferToServiceCenter">' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="yes">Yes</button>' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="no">No</button>' +
                            '<button type="button" class="tri-check-btn" data-trf-tri-opt="blank">Blank</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="field-row"><label>Priority</label><select data-trf-key="priority">' + makeOpts(PRIORITY_OPTIONS) + '</select></div>' +
                    '<div class="field-row"><label>Quoted / Est. Price (TT$)</label><input type="text" class="price-input" data-trf-key="price" placeholder="e.g. 250.00" /></div>' +
                    '<div class="field-row full"><label>Reported Problems</label><textarea rows="2" data-trf-key="description" placeholder="Fault description or transfer instructions..."></textarea></div>' +
                    '<div class="field-row full"><label>Work Done / Tech Bench Notes (Optional)</label><textarea rows="2" data-trf-key="workDone" placeholder="Initial checks or work performed..."></textarea></div>' +
                    '<div class="field-row full">' +
                        '<label>Repair Service Disclaimers</label>' +
                        '<div class="disclaimer-dropdown">' +
                            '<button type="button" class="disclaimer-dropdown-btn" data-trf-act="toggle-disclaimers" aria-expanded="false">' +
                                '<span class="disclaimer-dropdown-label" data-trf-el="disclaimer-label">1 selected</span>' +
                                '<span>&#9662;</span>' +
                            '</button>' +
                            '<div class="disclaimer-dropdown-menu" data-trf-el="disclaimer-menu" hidden></div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>' +
            '<div class="stock-section-card">' +
                '<div class="panel-head">' +
                    '<span class="panel-title">Replacement Parts &amp; Fees</span>' +
                    '<button type="button" data-trf-act="add-part" style="padding:3px 8px;font-size:11px;">+ Add Part</button>' +
                '</div>' +
                '<div class="parts-editor-head has-scanner"><span>Part Used</span><span>Serial / SKU</span><span style="text-align:center;">Qty</span><span style="text-align:right;">Unit $</span><span style="text-align:right;">Total $</span><span></span></div>' +
                '<div class="parts-editor-wrap" data-trf-el="parts-list"></div>' +
                '<div class="parts-fees-grid">' +
                    '<div class="parts-fee-field"><label>Diagnostic Fee (TT$)</label><input type="text" inputmode="decimal" data-trf-key="diagnosticFee" placeholder="0.00" /></div>' +
                    '<div class="parts-fee-field"><label>Service Charge (TT$)</label><input type="text" inputmode="decimal" data-trf-key="serviceCharge" placeholder="0.00" /></div>' +
                '</div>' +
                '<div class="parts-totals-bar" data-trf-el="parts-totals"><span>0 items</span><span>Total Due: <strong>TT$ 0.00</strong></span></div>' +
                '<div class="parts-note-field"><label>Fee / Transfer Note (Optional)</label><textarea rows="2" maxlength="500" data-trf-key="chargeNote" placeholder="Optional note for parts/charges or transfer"></textarea></div>' +
            '</div>' +
        '</div>';
    }

    function closeTransferPopout() {
        const session = transferPopoutSession;
        const wrapper = transferPopoutWrapper;
        transferPopoutWrapper = null;
        transferPopoutSession = null;
        if (session && session.box) themedBoxes.delete(session.box);
        if (session && typeof session.cleanup === 'function') {
            try { session.cleanup(); } catch (_) {}
        }
        if (wrapper) closePopoverWrapper(wrapper);
        document.querySelectorAll('#tm-transfer-wrapper').forEach((el) => {
            try { el.remove(); } catch (_) {}
        });
    }

    function ensureTransferPopout() {
        if (!document.body) return;
        if (transferPopoutWrapper && transferPopoutWrapper.isConnected && transferPopoutWrapper.parentElement === document.body && transferPopoutWrapper.shadowRoot) {
            return;
        }
        const domMatches = document.querySelectorAll('#tm-transfer-wrapper');
        if (transferPopoutWrapper && transferPopoutWrapper.isConnected && transferPopoutWrapper.shadowRoot) {
            if (domMatches.length > 1) {
                domMatches.forEach((el) => { if (el !== transferPopoutWrapper) el.remove(); });
            }
            if (transferPopoutWrapper.parentElement !== document.body) {
                document.body.appendChild(transferPopoutWrapper);
            }
            if (transferPopoutSession && typeof transferPopoutSession.reclamp === 'function') {
                transferPopoutSession.reclamp();
            }
            if (transferPopoutSession && transferPopoutSession.box) {
                applyThemeToBox(transferPopoutSession.box);
            }
            return;
        }

        if (domMatches.length || transferPopoutWrapper || transferPopoutSession) {
            closeTransferPopout();
        }

        let preferredBottom = loadTransferEdgeBottom();
        let isExpanded = loadTransferExpandedPref();
        let draft = loadStandaloneTransferDraft() || createStandaloneTransferDraft();
        let showAllDisclaimers = false;

        const wrapper = makeFloatingWrapper('tm-transfer-wrapper', {
            top: 'auto',
            left: 'auto',
            right: '0px',
            bottom: Math.round(preferredBottom) + 'px',
        });
        const shadow = wrapper.attachShadow({ mode: 'open' });

        const box = document.createElement('div');
        box.className = 'box build-box' + (isExpanded ? '' : ' collapsed');
        box.innerHTML =
            '<button type="button" class="build-edge-handle transfer-edge-handle" data-act="edge-toggle" aria-expanded="' + (isExpanded ? 'true' : 'false') + '" aria-label="' + (isExpanded ? 'Close Transfer Form' : 'Open Transfer Form') + '" title="' + (isExpanded ? 'Close Transfer Form (>) · Drag vertically · Double-click to reset (Alt+Shift+T)' : 'Open Transfer Form (<) · Drag vertically · Double-click to reset (Alt+Shift+T)') + '">' +
                '<span class="build-edge-chevron" aria-hidden="true">' +
                    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"></polyline></svg>' +
                '</span>' +
                '<span class="build-edge-label">TR</span>' +
                '<span class="build-edge-dots" aria-hidden="true"><span></span><span></span><span></span></span>' +
                '<span class="build-edge-badge" hidden>ATT</span>' +
            '</button>' +
            '<div class="build-drawer-content"' + (isExpanded ? '' : ' hidden') + '>' +
                '<div class="mini-bar">' +
                    '<div class="mini-info" title="Drag vertically · Double-click grip to reset (Alt+Shift+T)">' +
                        '<span class="drag-grip" aria-hidden="true">&#8942;&#8942;</span>' +
                        '<span class="mini-title">Transfer Form</span>' +
                        '<span class="ticket-id-badge">TRF</span>' +
                        '<span class="transfer-mini-pill">Outside Ticket</span>' +
                    '</div>' +
                    '<div class="mini-actions">' +
                        '<button type="button" data-act="toggle-pop" class="build-arrow-btn" aria-label="Close Transfer Form" title="Close Transfer Form (Alt+Shift+T)">' +
                            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"></polyline></svg>' +
                        '</button>' +
                    '</div>' +
                '</div>' +
                '<div class="popout-body">' +
                    '<div class="ticket-summary-strip">' +
                        '<div class="summary-main">' +
                            '<div class="summary-customer">Standalone Transfer Form</div>' +
                            '<div class="summary-sub">SERVICE / REPAIR FORM · Right ATTN Rail</div>' +
                        '</div>' +
                        '<div class="summary-badges">' +
                            '<span class="summary-tag transfer" data-trf-el="route-tag">Transfer</span>' +
                        '</div>' +
                    '</div>' +
                    '<div class="scroll-body">' +
                        buildTransferDrawerBodyHTML() +
                    '</div>' +
                    '<label class="no-cust-toggle-bar" data-trf-el="no-cust-bar" title="Disable bottom Customer Copy and expand the Service / Repair Form to fill the full page">' +
                        '<span class="no-cust-toggle-left">' +
                            '<input type="checkbox" data-trf-check="no-cust" />' +
                            '<span class="no-cust-toggle-title">Disable Customer Copy</span>' +
                        '</span>' +
                        '<span class="no-cust-toggle-sub" data-trf-el="no-cust-sub">2-Half Sheet</span>' +
                    '</label>' +
                    '<div class="foot">' +
                        '<button type="button" data-act="preview">Preview</button>' +
                        '<button type="button" data-act="export">JSON</button>' +
                        '<button type="button" data-act="png">Save PNG</button>' +
                        '<button type="button" data-act="print" class="primary">Print Form</button>' +
                    '</div>' +
                '</div>' +
            '</div>';

        const panelEl = box.querySelector('.transfer-drawer-panel');
        if (panelEl) panelEl.hidden = false;

        themedBoxes.add(box);
        applyThemeToBox(box);

        const edgeHandle = box.querySelector('.build-edge-handle');
        const edgeBadge = box.querySelector('.build-edge-badge');
        const drawerContent = box.querySelector('.build-drawer-content');
        const miniBar = box.querySelector('.mini-bar');
        const dragGrip = box.querySelector('.drag-grip');
        const badgeEl = box.querySelector('.ticket-id-badge');
        const miniPillEl = box.querySelector('.transfer-mini-pill');
        const toggleBtn = box.querySelector('[data-act="toggle-pop"]');
        const summaryCustomerEl = box.querySelector('.summary-customer');
        const summarySubEl = box.querySelector('.summary-sub');
        const routeTagEl = box.querySelector('[data-trf-el="route-tag"]');
        const attnBannerEl = box.querySelector('[data-trf-el="attn-banner"]');
        const attnTextEl = box.querySelector('[data-trf-el="attn-text"]');
        const warrantyBtn = box.querySelector('[data-trf-act="toggle-warranty"]');
        const warrantyStateEl = box.querySelector('[data-trf-el="warranty-state"]');
        const equipmentListEl = box.querySelector('[data-trf-el="equipment-list"]');
        const partsListEl = box.querySelector('[data-trf-el="parts-list"]');
        const partsTotalsEl = box.querySelector('[data-trf-el="parts-totals"]');
        const disclaimerBtnEl = box.querySelector('[data-trf-act="toggle-disclaimers"]');
        const disclaimerLabelEl = box.querySelector('[data-trf-el="disclaimer-label"]');
        const disclaimerMenuEl = box.querySelector('[data-trf-el="disclaimer-menu"]');
        const noCustBarEl = box.querySelector('[data-trf-el="no-cust-bar"]');
        const noCustCheckEl = box.querySelector('[data-trf-check="no-cust"]');
        const noCustSubEl = box.querySelector('[data-trf-el="no-cust-sub"]');
        const pngBtn = box.querySelector('[data-act="png"]');

        function applyEdgeBottom(nextBottom, persist) {
            const clamped = clampBuildEdgeBottom(nextBottom, box);
            if (persist) preferredBottom = clamped;
            applyFloatingWrapperStyles(wrapper, {
                top: 'auto',
                left: 'auto',
                right: '0px',
                bottom: Math.round(clamped) + 'px',
            });
            return clamped;
        }

        function setExpanded(expanded) {
            isExpanded = Boolean(expanded);
            if (isExpanded && buildPopoutSession && typeof buildPopoutSession.isExpanded === 'function' && buildPopoutSession.isExpanded()) {
                buildPopoutSession.setExpanded(false);
            }
            box.classList.toggle('collapsed', !isExpanded);
            if (drawerContent) drawerContent.hidden = !isExpanded;
            if (edgeHandle) {
                edgeHandle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
                edgeHandle.setAttribute('aria-label', isExpanded ? 'Close Transfer Form' : 'Open Transfer Form');
                edgeHandle.setAttribute('title', isExpanded
                    ? 'Close Transfer Form (>) · Drag vertically · Double-click to reset (Alt+Shift+T)'
                    : 'Open Transfer Form (<) · Drag vertically · Double-click to reset (Alt+Shift+T)');
            }
            saveTransferExpandedPref(isExpanded);
            requestAnimationFrame(() => applyEdgeBottom(preferredBottom, false));
        }

        function getPayloadData() {
            box.querySelectorAll('[data-trf-key]').forEach((el) => {
                const k = el.getAttribute('data-trf-key');
                if (k) draft[k] = el.value;
            });
            const diagNum = parseMoneyNumber(draft.diagnosticFee);
            return Object.assign({}, createStandaloneTransferDraft(draft), {
                _standaloneTransfer: true,
                ticketCategory: 'customer',
                buildSource: 'customer',
                hideAttBox: false,
                diagnosticFeePaid: resolveTriCheckPair(draft.diagnosticFeePaid, (Number.isFinite(diagNum) && diagNum > 0) ? 'yes' : 'blank').state,
                itemChecked: resolveTriCheckPair(draft.itemChecked, 'blank').state,
                transferToServiceCenter: resolveTriCheckPair(draft.transferToServiceCenter, 'yes').state,
                disableCustomerCopy: getDisableCustomerCopyPref(),
                autoscale: true,
                _ticketType: 'Transfer Form',
            });
        }

        function refreshTotalsUi() {
            const cleanParts = sanitizeBuildParts(draft.buildParts);
            const filledCount = cleanParts.filter((p) => p.part.trim() || p.serial.trim() || p.price.trim()).length;
            const partTotals = computeBuildPartsTotals(cleanParts);
            const diagNum = parseMoneyNumber(draft.diagnosticFee);
            const svcNum = parseMoneyNumber(draft.serviceCharge);
            const totalDue = partTotals.extendedSum + (Number.isFinite(diagNum) ? diagNum : 0) + (Number.isFinite(svcNum) ? svcNum : 0);
            if (partsTotalsEl) {
                partsTotalsEl.innerHTML =
                    '<span>' + filledCount + ' part' + (filledCount === 1 ? '' : 's') + ' (TT$ ' + partTotals.extendedSum.toFixed(2) + ')</span>' +
                    '<span>Total Due: <strong>TT$ ' + totalDue.toFixed(2) + '</strong></span>';
            }
        }

        function refreshDisclaimersUi() {
            const activeKeys = Array.isArray(draft.disclaimers) ? draft.disclaimers : [];
            const selected = REPAIR_DISCLAIMERS.filter((d) => activeKeys.includes(d.key));
            if (disclaimerLabelEl) {
                if (selected.length === 0) {
                    disclaimerLabelEl.textContent = 'Select repair disclaimers...';
                    disclaimerLabelEl.classList.add('placeholder');
                } else if (selected.length === 1) {
                    disclaimerLabelEl.textContent = selected[0].title;
                    disclaimerLabelEl.classList.remove('placeholder');
                } else {
                    disclaimerLabelEl.textContent = selected.length + ' disclaimers selected';
                    disclaimerLabelEl.classList.remove('placeholder');
                }
            }
            if (!disclaimerMenuEl) return;
            disclaimerMenuEl.innerHTML = '';
            const normCat = normalizeDisclaimerCategory(draft.category);
            const visibleList = getDisclaimersForCategory(normCat, showAllDisclaimers);
            const bar = document.createElement('div');
            bar.className = 'disclaimer-menu-bar';
            const catSpan = document.createElement('span');
            catSpan.className = 'disclaimer-menu-cat';
            catSpan.textContent = showAllDisclaimers ? ('All Disclaimers (' + visibleList.length + ')') : normCat;
            const allBtn = document.createElement('button');
            allBtn.type = 'button';
            allBtn.className = 'disclaimer-menu-all-btn';
            allBtn.textContent = showAllDisclaimers ? 'Filter Category' : 'Show All (' + REPAIR_DISCLAIMERS.length + ')';
            allBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                showAllDisclaimers = !showAllDisclaimers;
                refreshDisclaimersUi();
            });
            bar.append(catSpan, allBtn);
            disclaimerMenuEl.appendChild(bar);

            visibleList.forEach((d) => {
                const row = document.createElement('label');
                row.className = 'disclaimer-dropdown-option';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = activeKeys.includes(d.key);
                cb.addEventListener('change', () => {
                    const nextSet = new Set(Array.isArray(draft.disclaimers) ? draft.disclaimers : []);
                    if (cb.checked) nextSet.add(d.key);
                    else nextSet.delete(d.key);
                    draft.disclaimers = Array.from(nextSet);
                    saveStandaloneTransferDraft(draft);
                    refreshDisclaimersUi();
                });
                const txtWrap = document.createElement('div');
                txtWrap.className = 'disclaimer-option-text';
                const tEl = document.createElement('span');
                tEl.className = 'disclaimer-option-title';
                tEl.textContent = d.title;
                const dEl = document.createElement('span');
                dEl.className = 'disclaimer-option-desc';
                dEl.textContent = d.description;
                txtWrap.append(tEl, dEl);
                row.append(cb, txtWrap);
                disclaimerMenuEl.appendChild(row);
            });
        }

        function refreshChrome() {
            const fromB = normalizeBranchName(draft.branch || '');
            const toB = normalizeBranchName(draft.toBranch || '');
            const attRaw = String(draft.sentToTechnician || '').trim();
            const hasAtt = Boolean(attRaw && attRaw.toLowerCase() !== 'unassigned');
            const attFirstRaw = hasAtt ? (attRaw.split(/\s+/)[0] || attRaw) : '';
            const attFirstUpper = attFirstRaw.toUpperCase();
            let railText = '';
            if (attFirstUpper && toB) railText = 'ATTN: ' + attFirstUpper + ' (' + toB.toUpperCase() + ')';
            else if (attFirstUpper) railText = 'ATTN: ' + attFirstUpper;
            else if (toB) railText = 'ATTN: SERVICE CENTER (' + toB.toUpperCase() + ')';

            if (badgeEl) badgeEl.textContent = String(draft.ticketId || 'TRF').trim() || 'TRF';
            if (edgeBadge) {
                if (hasAtt) {
                    const initials = attRaw.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 3);
                    edgeBadge.textContent = initials || 'ATT';
                    edgeBadge.hidden = false;
                } else if (toB) {
                    edgeBadge.textContent = toB.slice(0, 3).toUpperCase();
                    edgeBadge.hidden = false;
                } else {
                    edgeBadge.hidden = true;
                }
            }
            if (miniPillEl) {
                miniPillEl.textContent = toB ? (fromB ? fromB + ' \u2192 ' + toB : '\u2192 ' + toB) : (attFirstRaw ? 'ATTN: ' + attFirstRaw : 'Outside Ticket');
            }
            if (attnBannerEl && attnTextEl) {
                if (railText) {
                    attnTextEl.textContent = railText;
                    attnBannerEl.classList.remove('is-empty');
                } else {
                    attnTextEl.textContent = 'ATTN Rail: Blank (select To Branch or Sent To Tech)';
                    attnBannerEl.classList.add('is-empty');
                }
            }
            const custTitle = String(draft.customer || '').trim() || 'Walk-in / Standalone Transfer';
            const devTitle = String(draft.device || '').trim();
            if (summaryCustomerEl) summaryCustomerEl.textContent = devTitle ? (custTitle + ' · ' + devTitle) : custTitle;
            if (summarySubEl) {
                const subParts = [
                    (fromB || 'Origin') + ' \u2192 ' + (toB || 'Service Center'),
                    attFirstRaw ? ('ATTN: ' + attFirstRaw) : '',
                    draft.serial ? ('SN: ' + draft.serial) : '',
                ].filter(Boolean);
                summarySubEl.textContent = subParts.join(' · ');
            }
            if (routeTagEl) routeTagEl.textContent = attFirstRaw ? ('ATT: ' + attFirstRaw) : (toB || 'Transfer');
            if (warrantyBtn && warrantyStateEl) {
                const isOn = Boolean(draft.warranty);
                warrantyBtn.classList.toggle('is-on', isOn);
                warrantyBtn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
                warrantyStateEl.textContent = isOn ? 'Yes' : 'No';
            }
            const diagFeeNum = parseMoneyNumber(draft.diagnosticFee);
            const triStates = {
                diagnosticFeePaid: resolveTriCheckPair(draft.diagnosticFeePaid, (Number.isFinite(diagFeeNum) && diagFeeNum > 0) ? 'yes' : 'blank').state,
                itemChecked: resolveTriCheckPair(draft.itemChecked, 'blank').state,
                transferToServiceCenter: resolveTriCheckPair(draft.transferToServiceCenter, 'yes').state,
            };
            box.querySelectorAll('[data-trf-tri]').forEach((grp) => {
                const k = grp.getAttribute('data-trf-tri');
                const activeVal = triStates[k] || 'blank';
                grp.querySelectorAll('[data-trf-tri-opt]').forEach((btn) => {
                    const isAct = btn.getAttribute('data-trf-tri-opt') === activeVal;
                    btn.classList.toggle('active', isAct);
                    btn.setAttribute('aria-checked', isAct ? 'true' : 'false');
                });
            });
            refreshNoCustToggle();
            refreshTotalsUi();
        }

        function refreshNoCustToggle() {
            const disabled = getDisableCustomerCopyPref();
            if (noCustCheckEl) noCustCheckEl.checked = disabled;
            if (noCustBarEl) noCustBarEl.classList.toggle('is-disabled', disabled);
            if (noCustSubEl) noCustSubEl.textContent = disabled ? 'Single Full-Page Form Only' : '2-Half Sheet';
        }

        function syncEquipmentSummaryFields() {
            const sum = summarizeEquipmentItems(draft.equipmentItems);
            draft.device = sum.deviceSummary;
            draft.serial = sum.serialSummary;
        }

        function renderEquipmentList() {
            if (!equipmentListEl) return;
            renderEquipmentRowsEditor(equipmentListEl, draft.equipmentItems, (nextItems) => {
                draft.equipmentItems = sanitizeEquipmentItems(nextItems);
                syncEquipmentSummaryFields();
                saveStandaloneTransferDraft(draft);
                refreshChrome();
            }, {
                enableBarcodeScanner: true,
                onScanBarcode: (idx, serInp) => {
                    const list = sanitizeEquipmentItems(draft.equipmentItems);
                    const cur = list[idx] || { kind: 'other', serial: '' };
                    const meta = EQUIPMENT_KINDS.find((k) => k.kind === cur.kind) || EQUIPMENT_KINDS[4];
                    openStockBarcodeScannerModal({
                        title: 'Transfer Form · Scan ' + meta.shortLabel + ' Serial No.',
                        initialValue: serInp ? serInp.value : (cur.serial || ''),
                        onScan: (code) => {
                            draft.equipmentItems = sanitizeEquipmentItems(draft.equipmentItems);
                            if (draft.equipmentItems[idx]) {
                                draft.equipmentItems[idx].serial = code;
                                if (code.trim()) draft.equipmentItems[idx].checked = true;
                            }
                            syncEquipmentSummaryFields();
                            renderEquipmentList();
                            saveStandaloneTransferDraft(draft);
                            refreshChrome();
                        },
                    });
                },
            });
        }

        function renderPartsList() {
            if (!partsListEl) return;
            renderPartsRowsEditor(partsListEl, draft.buildParts, (nextParts) => {
                draft.buildParts = nextParts;
                saveStandaloneTransferDraft(draft);
                refreshTotalsUi();
            }, {
                enableBarcodeScanner: true,
                enableBarcodeGenerator: true,
                onScanBarcode: (idx, serInp) => {
                    const partItem = sanitizeBuildParts(draft.buildParts)[idx] || {};
                    const partTitle = String(partItem.part || '').trim() || ('Part #' + (idx + 1));
                    openStockBarcodeScannerModal({
                        title: 'Transfer Form · Scan ' + partTitle + ' Serial / SKU',
                        initialValue: serInp ? serInp.value : (partItem.serial || ''),
                        onScan: (code) => {
                            draft.buildParts = sanitizeBuildParts(draft.buildParts);
                            if (draft.buildParts[idx]) draft.buildParts[idx].serial = code;
                            if (serInp) serInp.value = code;
                            saveStandaloneTransferDraft(draft);
                            refreshTotalsUi();
                        },
                    });
                },
                onGenerateBarcode: (idx) => {
                    const partItem = sanitizeBuildParts(draft.buildParts)[idx] || {};
                    openStockBarcodeModal({
                        title: 'Transfer Form · ' + (partItem.part || 'Part #' + (idx + 1)) + ' Barcode',
                        initialValue: partItem.serial || '',
                        onValueChange: (code) => {
                            draft.buildParts = sanitizeBuildParts(draft.buildParts);
                            if (draft.buildParts[idx]) draft.buildParts[idx].serial = code;
                            renderPartsList();
                            saveStandaloneTransferDraft(draft);
                        },
                    });
                },
            });
        }

        function applyDraftToDom() {
            box.querySelectorAll('[data-trf-key]').forEach((el) => {
                const k = el.getAttribute('data-trf-key');
                if (!k || shadow.activeElement === el) return;
                setElementValueSafely(el, draft[k] !== undefined ? draft[k] : '');
            });
            syncEquipmentSummaryFields();
            renderEquipmentList();
            renderPartsList();
            refreshDisclaimersUi();
            refreshChrome();
        }

        box.querySelectorAll('[data-trf-key]').forEach((el) => {
            ['keydown', 'keyup', 'keypress'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
            const onEdit = () => {
                const k = el.getAttribute('data-trf-key');
                if (!k) return;
                draft[k] = el.value;
                saveStandaloneTransferDraft(draft);
                if (k === 'category') refreshDisclaimersUi();
                refreshChrome();
            };
            el.addEventListener('input', onEdit);
            el.addEventListener('change', onEdit);
        });

        box.querySelector('[data-trf-act="swap-branches"]').addEventListener('click', () => {
            const prevFrom = draft.branch || '';
            draft.branch = draft.toBranch || '';
            draft.toBranch = prevFrom;
            saveStandaloneTransferDraft(draft);
            applyDraftToDom();
        });
        if (noCustCheckEl) {
            noCustCheckEl.addEventListener('change', () => {
                setDisableCustomerCopyPref(noCustCheckEl.checked);
                refreshNoCustToggle();
                if (createSession && typeof createSession.refreshNoCustUi === 'function') {
                    try { createSession.refreshNoCustUi(); } catch (_) {}
                }
            });
        }
        box.querySelector('[data-trf-act="reset-draft"]').addEventListener('click', () => {
            draft = createStandaloneTransferDraft({
                ticketId: '',
                branch: draft.branch || syncAssignedStoreFromDom(),
                techAssigned: draft.techAssigned || 'Unassigned',
            });
            saveStandaloneTransferDraft(draft);
            applyDraftToDom();
            showNotice('Transfer Form Cleared', 'Started a fresh blank standalone transfer draft.');
        });
        box.querySelector('[data-trf-act="add-equip"]').addEventListener('click', () => {
            draft.equipmentItems = sanitizeEquipmentItems(draft.equipmentItems);
            draft.equipmentItems.push({ kind: 'other', checked: false, model: '', serial: '' });
            saveStandaloneTransferDraft(draft);
            renderEquipmentList();
            refreshChrome();
        });
        if (warrantyBtn) {
            warrantyBtn.addEventListener('click', () => {
                draft.warranty = !draft.warranty;
                saveStandaloneTransferDraft(draft);
                refreshChrome();
            });
        }
        box.querySelectorAll('[data-trf-tri]').forEach((grp) => {
            const triKey = grp.getAttribute('data-trf-tri');
            grp.querySelectorAll('[data-trf-tri-opt]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const opt = normalizeTriCheckState(btn.getAttribute('data-trf-tri-opt'));
                    if (!triKey || !opt) return;
                    draft[triKey] = opt;
                    saveStandaloneTransferDraft(draft);
                    refreshChrome();
                });
            });
        });
        if (disclaimerBtnEl && disclaimerMenuEl) {
            disclaimerBtnEl.addEventListener('click', () => {
                const nextHidden = !disclaimerMenuEl.hidden;
                disclaimerMenuEl.hidden = nextHidden;
                disclaimerBtnEl.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
            });
        }
        box.querySelector('[data-trf-act="add-part"]').addEventListener('click', () => {
            draft.buildParts = sanitizeBuildParts(draft.buildParts);
            draft.buildParts.push({ part: '', serial: '', qty: '1', price: '', extended: '' });
            saveStandaloneTransferDraft(draft);
            renderPartsList();
            refreshTotalsUi();
        });

        let suppressClickUntil = 0;
        let dragState = null;

        function bindVerticalDrag(targetEl, ignoreSelector) {
            targetEl.addEventListener('pointerdown', (e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (ignoreSelector && e.target && e.target.closest && e.target.closest(ignoreSelector)) return;
                const currentRenderedBottom = parseFloat(wrapper.style.bottom);
                const startBottom = Number.isFinite(currentRenderedBottom) ? currentRenderedBottom : preferredBottom;
                dragState = {
                    el: targetEl,
                    pointerId: e.pointerId,
                    startY: e.clientY,
                    origBottom: startBottom,
                    lastBottom: startBottom,
                    moved: false,
                };
                targetEl.classList.add('dragging');
                try { targetEl.setPointerCapture(e.pointerId); } catch (_) {}
            });
            targetEl.addEventListener('pointermove', (e) => {
                if (!dragState || dragState.el !== targetEl || e.pointerId !== dragState.pointerId) return;
                const dy = e.clientY - dragState.startY;
                if (!dragState.moved && Math.abs(dy) < 5) return;
                dragState.moved = true;
                dragState.lastBottom = applyEdgeBottom(dragState.origBottom - dy, true);
            });
            const finishDrag = (e) => {
                if (!dragState || dragState.el !== targetEl || (e && e.pointerId !== undefined && e.pointerId !== dragState.pointerId)) return;
                const moved = dragState.moved;
                const finalBottom = dragState.lastBottom;
                try { targetEl.releasePointerCapture(dragState.pointerId); } catch (_) {}
                dragState = null;
                targetEl.classList.remove('dragging');
                if (moved) {
                    suppressClickUntil = performance.now() + 180;
                    preferredBottom = finalBottom;
                    saveTransferEdgeBottom(preferredBottom);
                }
            };
            targetEl.addEventListener('pointerup', finishDrag);
            targetEl.addEventListener('pointercancel', finishDrag);
        }

        bindVerticalDrag(edgeHandle, null);
        bindVerticalDrag(miniBar, '.mini-actions, button');

        const resetEdgePos = (e) => {
            e.stopPropagation();
            preferredBottom = DEFAULT_TRANSFER_EDGE_BOTTOM;
            applyEdgeBottom(preferredBottom, true);
            saveTransferEdgeBottom(preferredBottom);
        };
        dragGrip.addEventListener('dblclick', resetEdgePos);
        edgeHandle.addEventListener('dblclick', resetEdgePos);

        edgeHandle.addEventListener('click', (e) => {
            e.stopPropagation();
            if (performance.now() < suppressClickUntil) return;
            setExpanded(!isExpanded);
        });
        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setExpanded(false);
        });

        box.querySelector('[data-act="preview"]').addEventListener('click', () => {
            previewTicket(getPayloadData());
        });
        box.querySelector('[data-act="export"]').addEventListener('click', () => {
            const payload = getPayloadData();
            if (exportTicketJson(payload)) {
                logRecordsToBridge(payload, 'manual-log');
                showNotice('Transfer JSON Saved', 'Downloaded wizz-ticket-' + (payload.ticketId || 'transfer') + '.json and logged entry.');
            }
        });
        if (pngBtn) {
            pngBtn.addEventListener('click', async () => {
                const payload = getPayloadData();
                pngBtn.disabled = true;
                pngBtn.textContent = 'Saving...';
                try {
                    await fetchLogoDataUrl().catch(() => {});
                    const blob = await buildFormImageBlob(payload, getEffectiveStockPngPresetKey());
                    const slug = String(payload.ticketId || 'transfer').replace(/[^\w-]+/g, '');
                    downloadBlobFile(blob, 'wizz-transfer-' + slug + '.png');
                    logRecordsToBridge(payload, 'save-png');
                    showNotice('Transfer PNG Saved', 'Downloaded transfer form image for ' + (payload.ticketId || 'transfer') + '.');
                } catch (err) {
                    showNotice('PNG Export Failed', String(err && err.message ? err.message : err));
                } finally {
                    pngBtn.disabled = false;
                    pngBtn.textContent = 'Save PNG';
                }
            });
        }
        box.querySelector('[data-act="print"]').addEventListener('click', () => {
            const payload = getPayloadData();
            printTicket(payload);
            logRecordsToBridge(payload, 'print');
        });

        const onWindowResize = () => applyEdgeBottom(preferredBottom, false);
        window.addEventListener('resize', onWindowResize);

        transferPopoutSession = {
            box,
            refreshChrome,
            refreshNoCustToggle,
            refreshFromStorage: () => {
                const stored = loadStandaloneTransferDraft();
                if (stored) {
                    draft = stored;
                    applyDraftToDom();
                } else {
                    refreshNoCustToggle();
                }
            },
            reclamp: () => requestAnimationFrame(() => applyEdgeBottom(preferredBottom, false)),
            toggle: () => setExpanded(!isExpanded),
            isExpanded: () => isExpanded,
            setExpanded,
            cleanup: () => {
                window.removeEventListener('resize', onWindowResize);
            },
        };

        applyDraftToDom();
        attachShadowCss(shadow, POPOUT_COMMON_CSS);
        shadow.appendChild(box);
        document.body.appendChild(wrapper);
        transferPopoutWrapper = wrapper;
        requestAnimationFrame(() => applyEdgeBottom(preferredBottom, false));
    }

    function closeCreatePage() {
        if (!activeCreatePage) return;
        const session = createSession;
        const wrapper = activeCreatePage;
        activeCreatePage = null;
        createSession = null;
        if (session && session.box) themedBoxes.delete(session.box);
        if (session && typeof session.cleanup === 'function') {
            try { session.cleanup(); } catch (_) {}
        }
        closePopoverWrapper(wrapper);
    }

    function setElementValueSafely(input, newVal) {
        if (!input) return;
        if (input.getAttribute('role') === 'switch') {
            const checked = Boolean(newVal);
            input.setAttribute('aria-checked', checked ? 'true' : 'false');
            input.classList.toggle('is-on', checked);
            const stateEl = input.querySelector('.switch-state');
            if (stateEl) stateEl.textContent = checked ? 'Yes' : 'No';
            return;
        }
        if (input.classList && input.classList.contains('tri-check-group')) {
            const norm = normalizeTriCheckState(newVal) || 'blank';
            input.setAttribute('data-tri-val', norm);
            input.querySelectorAll('[data-tri-opt]').forEach((btn) => {
                const isAct = btn.getAttribute('data-tri-opt') === norm;
                btn.classList.toggle('active', isAct);
                btn.setAttribute('aria-checked', isAct ? 'true' : 'false');
            });
            return;
        }
        const valStr = newVal !== undefined && newVal !== null ? String(newVal) : '';
        if (input.tagName === 'SELECT') {
            if (valStr) {
                const hasOption = Array.from(input.options).some((o) => o.value === valStr || o.text === valStr);
                if (!hasOption) {
                    const extra = document.createElement('option');
                    extra.value = valStr;
                    extra.textContent = valStr;
                    input.appendChild(extra);
                }
                if (input.value !== valStr) input.value = valStr;
            } else {
                const hasEmptyOpt = Array.from(input.options).some((o) => o.value === '');
                if (hasEmptyOpt) input.value = '';
                else if (input.options.length > 0) input.selectedIndex = 0;
            }
            return;
        }
        if (input.value !== valStr) input.value = valStr;
    }

    function syncContainerInputsToValues(container, targetObj) {
        if (!container || !targetObj) return;
        container.querySelectorAll('[data-key]').forEach((input) => {
            const key = input.getAttribute('data-key');
            if (!key || key.startsWith('__')) return;
            if (key === 'disclaimers') {
                const visibleKeys = new Set();
                const checkedKeys = new Set();
                input.querySelectorAll('input[type="checkbox"][data-disclaimer]').forEach((cb) => {
                    const dk = cb.getAttribute('data-disclaimer');
                    if (!dk) return;
                    visibleKeys.add(dk);
                    if (cb.checked) checkedKeys.add(dk);
                });
                if (visibleKeys.size > 0) {
                    const prev = Array.isArray(targetObj[key]) ? targetObj[key] : [];
                    const keptOther = prev.filter((k) => !visibleKeys.has(k));
                    const merged = new Set([...keptOther, ...Array.from(checkedKeys)]);
                    targetObj[key] = REPAIR_DISCLAIMERS.map((d) => d.key).filter((k) => merged.has(k));
                }
            } else if (key === 'equipmentItems') {
                return;
            } else if (input.getAttribute('role') === 'switch') {
                targetObj[key] = input.getAttribute('aria-checked') === 'true';
            } else if (input.classList && input.classList.contains('tri-check-group')) {
                if (input.getAttribute('data-tri-explicit') === '1') {
                    const triVal = normalizeTriCheckState(input.getAttribute('data-tri-val'));
                    if (triVal) targetObj[key] = triVal;
                }
            } else {
                targetObj[key] = input.value;
            }
        });
    }

    function renderUnifiedFields(container, noteEl, onManualEdit) {
        container.innerHTML = '';

        const updateTransferStatus = () => {
            const isOpen = !unifiedValues.hideAttBox;
            const active = isTransferActive(unifiedValues);
            const printed = printedTickets.has(unifiedValues.ticketId);
            const complicated = isComplicatedRepair(unifiedValues);
            const clues = hasTransferClues(unifiedValues);
            const alertClosed = !isOpen && (complicated || clues);
            const clearBtn = container.querySelector('.clear-transfer-btn');
            const toggleBtn = container.querySelector('.transfer-toggle-btn');
            const badge = container.querySelector('.transfer-state-label');
            const warnEl = container.querySelector('.branch-warn');

            container.querySelectorAll('.transfer-field').forEach((el) => { el.hidden = !isOpen; });
            if (toggleBtn) {
                toggleBtn.className = 'transfer-toggle-btn' + (isOpen ? ' is-open' : '') + (alertClosed ? ' needs-alert' : '');
                toggleBtn.textContent = isOpen ? '✕ Close Transfer' : (alertClosed ? '⚠ Transfer' : '▾ Transfer');
                toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            }
            if (clearBtn) clearBtn.hidden = !(isOpen && active);
            if (badge) {
                badge.textContent = isOpen
                    ? (printed ? 'Open · Printed' : 'Open · Not printed yet')
                    : (alertClosed ? 'Recommended for job' : 'Closed · service only');
                badge.classList.toggle('active', isOpen || alertClosed);
            }
            if (warnEl) {
                const fromVal = normalizeBranchName(unifiedValues.branch || '');
                const toVal = normalizeBranchName(unifiedValues.toBranch || '');
                warnEl.hidden = !(isOpen && fromVal && toVal && fromVal === toVal);
            }
            if (noteEl) {
                const noCust = getDisableCustomerCopyPref();
                if (noCust) {
                    noteEl.textContent = isOpen
                        ? 'Full Page: Service / Repair Transfer Form (Vertical ATTN Edge) · Customer Copy disabled.'
                        : 'Full Page: Tech Copy only · Customer Copy disabled.';
                } else {
                    noteEl.textContent = isOpen
                        ? 'Top Half: Service / Repair Transfer Form (Vertical ATTN Edge) · Bottom Half: Customer Copy (1 sheet).'
                        : 'Top Half: Tech Copy · Bottom Half: Customer Copy (1 sheet).';
                }
            }
            refreshTriChecks();
        };

        const refreshTriChecks = () => {
            container.querySelectorAll('.tri-check-group[data-key]').forEach((grp) => {
                const k = grp.getAttribute('data-key');
                if (!k) return;
                const explicit = normalizeTriCheckState(unifiedValues[k]);
                grp.setAttribute('data-tri-explicit', explicit ? '1' : '0');
                setElementValueSafely(grp, getEffectiveTriCheckState(k, unifiedValues));
            });
        };

        UNIFIED_FIELDS.forEach((field) => {
            const { key, label, type, options, placeholder, placeholderOption, blankLabel, swapTarget, isTransferField, full, title, isTransferHeader } = field;

            if (type === 'section-header') {
                if (isTransferHeader) {
                    const sec = document.createElement('div');
                    sec.className = 'section-divider full';
                    sec.innerHTML =
                        '<div class="section-divider-left"><span class="section-divider-title">' + escapeHtml(title) + '</span><span class="transfer-state-label"></span></div>' +
                        '<div class="section-divider-actions"><button type="button" class="clear-transfer-btn" hidden>Clear</button><button type="button" class="transfer-toggle-btn"></button></div>';
                    sec.querySelector('.clear-transfer-btn').addEventListener('click', () => {
                        unifiedValues.toBranch = '';
                        unifiedValues.sentToTechnician = 'Unassigned';
                        setElementValueSafely(container.querySelector('[data-key="toBranch"]'), '');
                        setElementValueSafely(container.querySelector('[data-key="sentToTechnician"]'), 'Unassigned');
                        if (onManualEdit) { onManualEdit('toBranch'); onManualEdit('sentToTechnician'); }
                        updateTransferStatus();
                    });
                    sec.querySelector('.transfer-toggle-btn').addEventListener('click', () => {
                        unifiedValues.hideAttBox = !unifiedValues.hideAttBox;
                        if (onManualEdit) onManualEdit('hideAttBox');
                        updateTransferStatus();
                    });
                    container.appendChild(sec);
                    const desc = document.createElement('div');
                    desc.className = 'transfer-desc full';
                    desc.textContent = "Use Transfer if the repair looks complicated, is moving to another branch/tech, or hasn't been printed yet.";
                    container.appendChild(desc);
                } else {
                    const grp = document.createElement('div');
                    grp.className = 'field-group-label full';
                    grp.textContent = title;
                    container.appendChild(grp);
                }
                return;
            }

            const row = document.createElement('div');
            row.className = 'field-row' + (full ? ' full' : '') + (isTransferField ? ' transfer-field' : '');

            if (swapTarget) {
                const labelHead = document.createElement('div');
                labelHead.className = 'field-label-row';
                const lab = document.createElement('label');
                lab.textContent = label;
                const swapBtn = document.createElement('button');
                swapBtn.type = 'button';
                swapBtn.className = 'swap-btn';
                swapBtn.textContent = '⇄ Swap';
                swapBtn.addEventListener('click', () => {
                    const prevFrom = unifiedValues[swapTarget] || '';
                    const prevTo = unifiedValues[key] || '';
                    unifiedValues[swapTarget] = prevTo;
                    unifiedValues[key] = prevFrom;
                    setElementValueSafely(container.querySelector('[data-key="' + swapTarget + '"]'), prevTo);
                    setElementValueSafely(container.querySelector('[data-key="' + key + '"]'), prevFrom);
                    if (onManualEdit) { onManualEdit(swapTarget); onManualEdit(key); }
                    updateTransferStatus();
                });
                labelHead.append(lab, swapBtn);
                row.appendChild(labelHead);
            } else if (type !== 'switch' && type !== 'equipment' && type !== 'tri-check') {
                const lab = document.createElement('label');
                lab.textContent = label;
                row.appendChild(lab);
            }

            if (type === 'tri-check') {
                row.className = 'tri-check-row' + (full ? ' full' : '') + (isTransferField ? ' transfer-field' : '');
                const labelEl = document.createElement('span');
                labelEl.className = 'tri-check-label';
                labelEl.textContent = label;

                const grp = document.createElement('div');
                grp.className = 'tri-check-group';
                grp.setAttribute('role', 'radiogroup');
                grp.setAttribute('aria-label', label);
                grp.setAttribute('data-key', key);

                [
                    { val: 'yes', text: 'Yes' },
                    { val: 'no', text: 'No' },
                    { val: 'blank', text: 'Blank' },
                ].forEach(({ val, text }) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'tri-check-btn';
                    btn.setAttribute('data-tri-opt', val);
                    btn.setAttribute('role', 'radio');
                    btn.textContent = text;
                    btn.addEventListener('click', () => {
                        unifiedValues[key] = val;
                        grp.setAttribute('data-tri-explicit', '1');
                        setElementValueSafely(grp, val);
                        if (onManualEdit) onManualEdit(key);
                        updateTransferStatus();
                    });
                    grp.appendChild(btn);
                });

                const explicitState = normalizeTriCheckState(unifiedValues[key]);
                grp.setAttribute('data-tri-explicit', explicitState ? '1' : '0');
                setElementValueSafely(grp, getEffectiveTriCheckState(key, unifiedValues));

                row.append(labelEl, grp);
                container.appendChild(row);
                return;
            }

            if (type === 'switch') {
                row.className = 'field-row switch-row' + (full ? ' full' : '');
                const labelWrap = document.createElement('div');
                labelWrap.className = 'switch-label-wrap';
                const lab = document.createElement('label');
                lab.textContent = label;
                labelWrap.appendChild(lab);

                const switchBtn = document.createElement('button');
                switchBtn.type = 'button';
                switchBtn.className = 'switch-btn';
                switchBtn.setAttribute('role', 'switch');
                switchBtn.setAttribute('data-key', key);

                const stateSpan = document.createElement('span');
                stateSpan.className = 'switch-state';
                const trackSpan = document.createElement('span');
                trackSpan.className = 'switch-track';
                const thumbSpan = document.createElement('span');
                thumbSpan.className = 'switch-thumb';
                trackSpan.appendChild(thumbSpan);

                switchBtn.append(stateSpan, trackSpan);
                setElementValueSafely(switchBtn, Boolean(unifiedValues[key]));
                switchBtn.addEventListener('click', () => {
                    const nextVal = !Boolean(unifiedValues[key]);
                    unifiedValues[key] = nextVal;
                    setElementValueSafely(switchBtn, nextVal);
                    if (onManualEdit) onManualEdit(key);
                });

                row.append(labelWrap, switchBtn);
                container.appendChild(row);
                return;
            }

            if (type === 'disclaimers') {
                const dropdown = document.createElement('div');
                dropdown.className = 'disclaimer-dropdown';
                dropdown.setAttribute('data-key', key);

                const trigger = document.createElement('button');
                trigger.type = 'button';
                trigger.className = 'disclaimer-dropdown-btn';
                const triggerLabel = document.createElement('span');
                triggerLabel.className = 'disclaimer-dropdown-label';
                const arrow = document.createElement('span');
                arrow.className = 'disclaimer-dropdown-arrow';
                arrow.textContent = '▾';
                trigger.append(triggerLabel, arrow);

                const menu = document.createElement('div');
                menu.className = 'disclaimer-dropdown-menu';
                menu.hidden = true;
                let showAllCategories = false;

                const updateTriggerText = () => {
                    const cat = normalizeDisclaimerCategory(unifiedValues.category);
                    const selectedKeys = Array.isArray(unifiedValues[key]) ? unifiedValues[key] : [];
                    const selectedTitles = REPAIR_DISCLAIMERS
                        .filter((d) => selectedKeys.includes(d.key))
                        .map((d) => d.title);
                    triggerLabel.textContent = selectedTitles.length
                        ? selectedTitles.join(', ')
                        : ('Select ' + cat + ' disclaimers...');
                    triggerLabel.classList.toggle('placeholder', selectedTitles.length === 0);
                };

                const renderMenuOptions = (pruneToCategory = false) => {
                    const activeCat = normalizeDisclaimerCategory(unifiedValues.category);
                    const catList = getDisclaimersForCategory(activeCat, false);
                    if (pruneToCategory && !showAllCategories && Array.isArray(unifiedValues[key]) && unifiedValues[key].length) {
                        const allowedKeys = new Set(catList.map((d) => d.key));
                        const filtered = unifiedValues[key].filter((k) => allowedKeys.has(k));
                        if (filtered.length !== unifiedValues[key].length) {
                            unifiedValues[key] = filtered;
                        }
                    }

                    const selectedKeys = Array.isArray(unifiedValues[key]) ? unifiedValues[key] : [];
                    const baseVisible = getDisclaimersForCategory(activeCat, showAllCategories);
                    const baseVisibleSet = new Set(baseVisible.map((d) => d.key));
                    const extraSelected = showAllCategories
                        ? []
                        : REPAIR_DISCLAIMERS.filter((d) => selectedKeys.includes(d.key) && !baseVisibleSet.has(d.key));
                    const visibleList = [...baseVisible, ...extraSelected];
                    menu.innerHTML = '';

                    const headerBar = document.createElement('div');
                    headerBar.className = 'disclaimer-menu-bar';
                    const catLabel = document.createElement('span');
                    catLabel.className = 'disclaimer-menu-cat';
                    catLabel.textContent = showAllCategories ? 'All Categories' : activeCat;
                    const toggleAllBtn = document.createElement('button');
                    toggleAllBtn.type = 'button';
                    toggleAllBtn.className = 'disclaimer-menu-all-btn';
                    toggleAllBtn.textContent = showAllCategories ? 'Category Only' : 'Show All';
                    toggleAllBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        showAllCategories = !showAllCategories;
                        renderMenuOptions(false);
                    });
                    headerBar.append(catLabel, toggleAllBtn);
                    menu.appendChild(headerBar);

                    visibleList.forEach((disc) => {
                        const optLabel = document.createElement('label');
                        optLabel.className = 'disclaimer-dropdown-option';
                        const cb = document.createElement('input');
                        cb.type = 'checkbox';
                        cb.setAttribute('data-disclaimer', disc.key);
                        cb.checked = selectedKeys.includes(disc.key);
                        cb.addEventListener('change', () => {
                            const visibleChecked = new Set();
                            const visibleKeys = new Set(visibleList.map((item) => item.key));
                            menu.querySelectorAll('input[type="checkbox"][data-disclaimer]').forEach((el) => {
                                if (el.checked) visibleChecked.add(el.getAttribute('data-disclaimer'));
                            });
                            const prevKeys = Array.isArray(unifiedValues[key]) ? unifiedValues[key] : [];
                            const keptOther = prevKeys.filter((k) => !visibleKeys.has(k));
                            unifiedValues[key] = [...keptOther, ...Array.from(visibleChecked)];
                            updateTriggerText();
                            if (onManualEdit) onManualEdit(key);
                        });

                        const textWrap = document.createElement('div');
                        textWrap.className = 'disclaimer-option-text';
                        const titleSpan = document.createElement('span');
                        titleSpan.className = 'disclaimer-option-title';
                        titleSpan.textContent = showAllCategories && disc.categories && disc.categories[0]
                            ? disc.title + ' (' + disc.categories[0] + ')'
                            : disc.title;
                        const descSpan = document.createElement('span');
                        descSpan.className = 'disclaimer-option-desc';
                        descSpan.textContent = disc.description;
                        textWrap.append(titleSpan, descSpan);
                        optLabel.append(cb, textWrap);
                        menu.appendChild(optLabel);
                    });

                    updateTriggerText();
                };

                renderMenuOptions(false);
                container._refreshDisclaimerOptions = renderMenuOptions;
                trigger.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const willOpen = menu.hidden;
                    menu.hidden = !willOpen;
                    trigger.classList.toggle('open', willOpen);
                });
                menu.addEventListener('click', (e) => e.stopPropagation());
                dropdown.append(trigger, menu);
                row.appendChild(dropdown);
                container.appendChild(row);
                return;
            }

            if (type === 'equipment') {
                const card = document.createElement('div');
                card.className = 'equip-editor-card';
                card.setAttribute('data-key', key);

                const topBar = document.createElement('div');
                topBar.className = 'equip-editor-top';
                const titleSpan = document.createElement('span');
                titleSpan.className = 'equip-editor-title';
                titleSpan.textContent = label;
                const addBtn = document.createElement('button');
                addBtn.type = 'button';
                addBtn.style.cssText = 'padding:3px 8px;font-size:11px;min-height:24px;';
                addBtn.textContent = '+ Add Row';
                topBar.append(titleSpan, addBtn);

                const headRow = document.createElement('div');
                headRow.className = 'equip-editor-head';
                headRow.innerHTML = '<span style="text-align:center;">&#10003;</span><span>Type</span><span>Brand &amp; Model #</span><span>Serial No.</span><span></span>';

                const wrap = document.createElement('div');
                wrap.className = 'equip-editor-wrap';

                const handleItemsChange = (nextItems) => {
                    unifiedValues.equipmentItems = sanitizeEquipmentItems(nextItems);
                    if (onManualEdit) onManualEdit(key);
                    updateTransferStatus();
                };

                const renderEquip = () => {
                    const sourceItems = Array.isArray(unifiedValues.equipmentItems) && unifiedValues.equipmentItems.length > 0
                        ? unifiedValues.equipmentItems
                        : resolveEquipmentRowsFromData(unifiedValues);
                    renderEquipmentRowsEditor(wrap, sourceItems, handleItemsChange, { enableBarcodeScanner: true });
                };

                addBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const base = Array.isArray(unifiedValues.equipmentItems) && unifiedValues.equipmentItems.length > 0
                        ? sanitizeEquipmentItems(unifiedValues.equipmentItems)
                        : resolveEquipmentRowsFromData(unifiedValues);
                    base.push({ kind: 'other', checked: false, model: '', serial: '' });
                    handleItemsChange(base);
                    renderEquip();
                });

                renderEquip();
                container._refreshEquipmentEditor = renderEquip;
                card.append(topBar, headRow, wrap);
                row.appendChild(card);
                container.appendChild(row);
                return;
            }

            let input;
            if (type === 'select') {
                input = document.createElement('select');
                if (placeholderOption) {
                    const pOpt = document.createElement('option');
                    pOpt.value = '';
                    pOpt.textContent = placeholderOption;
                    input.appendChild(pOpt);
                }
                options.forEach((opt) => {
                    const o = document.createElement('option');
                    o.value = opt;
                    o.textContent = opt === '' ? (blankLabel || 'Unchecked') : opt;
                    input.appendChild(o);
                });
            } else if (type === 'textarea') {
                input = document.createElement('textarea');
                input.rows = 2;
                if (placeholder) input.placeholder = placeholder;
            } else {
                input = document.createElement('input');
                input.type = type;
                if (placeholder) input.placeholder = placeholder;
                if (key === 'price') input.className = 'price-input';
            }
            input.setAttribute('data-key', key);
            setElementValueSafely(input, unifiedValues[key] !== undefined ? unifiedValues[key] : '');
            if (type === 'select') unifiedValues[key] = input.value;
            ['keydown', 'keyup', 'keypress'].forEach((t) => input.addEventListener(t, (e) => e.stopPropagation()));
            input.addEventListener('input', () => {
                unifiedValues[key] = input.value;
                if (onManualEdit) onManualEdit(key);
                updateTransferStatus();
            });
            input.addEventListener('change', () => {
                unifiedValues[key] = input.value;
                if (onManualEdit) onManualEdit(key);
                updateTransferStatus();
            });

            row.appendChild(input);
            if (swapTarget) {
                const warn = document.createElement('div');
                warn.className = 'branch-warn';
                warn.textContent = 'Destination matches origin branch';
                warn.hidden = true;
                row.appendChild(warn);
            }
            container.appendChild(row);
        });

        updateTransferStatus();
        container._updateTransferStatus = updateTransferStatus;
        container._refreshTriChecks = refreshTriChecks;
    }

    // ============================================================ SECTION 9: Unified Customer Ticket Popout Menu
    function showCreatePage(startExpanded = false) {
        closeCreatePage();

        // --- 9A. Session State & Image Helpers

        let ticketCategory = 'customer';
        let buildSource = 'customer';
        let customerDroppedOffSigned = false;
        let chatMessageDraft = '';
        let chatMessageEdited = false;

        const initialDialogEl = getTicketDialog();
        const initialLiveId = readTicketId(initialDialogEl);
        let sessionTicketId = initialLiveId || generateTicketId();
        let hasRealSessionId = Boolean(initialLiveId);
        let observedDialogEl = initialDialogEl;
        let lastCrmSnapshot = {};
        const userEditedKeys = new Set();
        let draftSaveTimer = null;
        const VALID_DISCLAIMER_KEYS = new Set(REPAIR_DISCLAIMERS.map((d) => d.key));

        let autoscaleEnabled = (() => {
            try {
                const raw = localStorage.getItem(AUTOSCALE_PREF_KEY);
                return raw === null ? true : raw === 'true';
            } catch {
                return true;
            }
        })();
        let autoscalePreset = (() => {
            try {
                const raw = localStorage.getItem(AUTOSCALE_PRESET_KEY);
                return raw && AUTOSCALE_PRESETS[raw] ? raw : 'autoscale';
            } catch {
                return 'autoscale';
            }
        })();

        let attachedImages = []; // { id, rawFile, processedFile, previewUrl, origW, origH, scaledW, scaledH, wasScaled, customName }

        function stripImageExt(name) {
            return String(name || 'image').replace(/\.[^/.]+$/, '');
        }

        function getImageFileExt(file) {
            const nameMatch = String((file && file.name) || '').match(/\.([a-z0-9]{2,5})$/i);
            if (nameMatch) return nameMatch[1].toLowerCase();
            const type = String((file && file.type) || '').toLowerCase();
            if (type === 'image/png') return 'png';
            if (type === 'image/webp') return 'webp';
            if (type === 'image/gif') return 'gif';
            return 'jpg';
        }

        function sanitizeImageBaseName(name, fallbackName) {
            const cleaned = stripImageExt(String(name || '').trim()).replace(/[\\/:*?"<>|]+/g, '-').trim();
            if (cleaned) return cleaned;
            const fb = stripImageExt(String(fallbackName || '').trim()).replace(/[\\/:*?"<>|]+/g, '-').trim();
            return fb || 'image';
        }

        function buildNamedImageFile(item) {
            const srcFile = item && (item.processedFile || item.rawFile);
            if (!srcFile) return null;
            const ext = getImageFileExt(srcFile);
            const base = sanitizeImageBaseName(item.customName, item.rawFile && item.rawFile.name);
            const targetName = base + '.' + ext;
            if (srcFile.name === targetName) return srcFile;
            try {
                return new File([srcFile], targetName, {
                    type: srcFile.type || 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
                    lastModified: srcFile.lastModified || Date.now(),
                });
            } catch (_) {
                return srcFile;
            }
        }

        const syncKeys = [
            'customer', 'phone', 'email', 'price', 'techAssigned', 'branch', 'requestType',
            'subject', 'category', 'priority', 'device', 'serial', 'invoice',
            'accessories', 'warranty', 'description',
        ];

        unifiedValues = {
            ticketId: sessionTicketId,
            accessories: '',
            warranty: false,
            workDone: '',
            diagnosticFeePaid: '',
            itemChecked: 'blank',
            transferToServiceCenter: '',
            toBranch: '',
            sentToTechnician: 'Unassigned',
            hideAttBox: true,
            disclaimers: [],
            equipmentItems: null,
            buildParts: [{ part: '', serial: '', qty: '', price: '', extended: '' }],
            diagnosticFee: '',
            serviceCharge: '',
            chargeNote: '',
            hasCrmChargeForm: false,
        };

        const defaultAssignedStore = syncAssignedStoreFromDom();
        lastCrmSnapshot = readLiveCrmSnapshot();
        syncKeys.forEach((k) => {
            if (k === 'warranty') {
                if (typeof lastCrmSnapshot[k] === 'boolean') unifiedValues[k] = lastCrmSnapshot[k];
            } else if (lastCrmSnapshot[k]) {
                unifiedValues[k] = lastCrmSnapshot[k];
            }
        });
        if (!unifiedValues.branch) unifiedValues.branch = defaultAssignedStore;
        if (Array.isArray(lastCrmSnapshot.chargeParts) && lastCrmSnapshot.chargeParts.length > 0) {
            unifiedValues.buildParts = sanitizeBuildParts(lastCrmSnapshot.chargeParts);
        }
        if (lastCrmSnapshot.hasCrmChargeForm) {
            unifiedValues.diagnosticFee = lastCrmSnapshot.diagnosticFee || '0.00';
            unifiedValues.serviceCharge = lastCrmSnapshot.serviceCharge || '0.00';
            unifiedValues.chargeNote = lastCrmSnapshot.chargeNote || '';
            unifiedValues.hasCrmChargeForm = true;
        }

        function getContextDraftKey(snapshotObj) {
            const snap = snapshotObj || lastCrmSnapshot || {};
            const cust = normalizePersonName(snap.customer || '');
            const tail = normalizePersonName(snap.subject || snap.serial || snap.phone || '');
            if (!cust || !tail) return '';
            return 'ctx:' + cust + '|' + tail;
        }

        function getDraftStorageKey(snapshotOverride) {
            if (hasRealSessionId && sessionTicketId) {
                return 'id:' + String(sessionTicketId).trim();
            }
            return getContextDraftKey(snapshotOverride);
        }

        function buildTicketDraftSnapshot() {
            if (typeof fieldsEl !== 'undefined' && fieldsEl && fieldsEl.isConnected) {
                syncContainerInputsToValues(fieldsEl, unifiedValues);
            }
            const fieldsToSave = {};
            const keysToCheck = new Set(Array.from(userEditedKeys));
            if ((Array.isArray(unifiedValues.disclaimers) && unifiedValues.disclaimers.length > 0) || userEditedKeys.has('disclaimers')) {
                keysToCheck.add('disclaimers');
            }
            if (String(unifiedValues.workDone || '').trim() || userEditedKeys.has('workDone')) {
                keysToCheck.add('workDone');
            }
            if (String(unifiedValues.toBranch || '').trim() || userEditedKeys.has('toBranch')) {
                keysToCheck.add('toBranch');
            }
            if ((unifiedValues.sentToTechnician && unifiedValues.sentToTechnician !== 'Unassigned') || userEditedKeys.has('sentToTechnician')) {
                keysToCheck.add('sentToTechnician');
            }
            if (unifiedValues.hideAttBox === false || userEditedKeys.has('hideAttBox')) {
                keysToCheck.add('hideAttBox');
            }

            if (Array.isArray(unifiedValues.equipmentItems) && (userEditedKeys.has('equipmentItems') || hasActiveEquipmentItems(unifiedValues.equipmentItems))) {
                keysToCheck.add('equipmentItems');
            }

            keysToCheck.forEach((k) => {
                if (!k || k.startsWith('__') || k === 'ticketId') return;
                if (k === 'disclaimers') {
                    const cleanList = Array.isArray(unifiedValues.disclaimers)
                        ? unifiedValues.disclaimers.filter((dk) => VALID_DISCLAIMER_KEYS.has(dk))
                        : [];
                    fieldsToSave.disclaimers = Array.from(new Set(cleanList));
                } else if (k === 'equipmentItems') {
                    fieldsToSave.equipmentItems = sanitizeEquipmentItems(unifiedValues.equipmentItems);
                } else if (k === 'buildParts') {
                    fieldsToSave.buildParts = sanitizeBuildParts(unifiedValues.buildParts);
                } else if (k === 'warranty' || k === 'hideAttBox' || k === 'hasCrmChargeForm') {
                    fieldsToSave[k] = Boolean(unifiedValues[k]);
                } else {
                    fieldsToSave[k] = unifiedValues[k] !== undefined && unifiedValues[k] !== null ? String(unifiedValues[k]) : '';
                }
            });

            const hasMeaningfulState =
                Object.keys(fieldsToSave).length > 0 ||
                ticketCategory !== 'customer' ||
                buildSource !== 'customer' ||
                Boolean(customerDroppedOffSigned);
            if (!hasMeaningfulState) return null;

            return {
                ticketId: hasRealSessionId ? sessionTicketId : '',
                ticketCategory,
                buildSource,
                customerDroppedOffSigned: Boolean(customerDroppedOffSigned),
                editedKeys: Array.from(userEditedKeys),
                fields: fieldsToSave,
            };
        }

        function flushTicketDraft(snapshotOverride) {
            if (draftSaveTimer) {
                clearTimeout(draftSaveTimer);
                draftSaveTimer = null;
            }
            const key = getDraftStorageKey(snapshotOverride);
            if (!key) return;
            const snap = buildTicketDraftSnapshot();
            if (!snap) return;
            saveTicketDraft(key, snap);
            if (hasRealSessionId && sessionTicketId) {
                const ctxKey = getContextDraftKey(snapshotOverride || lastCrmSnapshot);
                if (ctxKey && ctxKey !== key) deleteTicketDraft(ctxKey);
            }
        }

        function persistTicketDraft() {
            if (draftSaveTimer) clearTimeout(draftSaveTimer);
            draftSaveTimer = setTimeout(() => {
                draftSaveTimer = null;
                flushTicketDraft();
            }, 80);
        }

        function applySavedTicketDraft(draft, applyToDom = false) {
            if (!draft || typeof draft !== 'object') return false;
            let applied = false;
            if (draft.ticketCategory === 'build' || draft.ticketCategory === 'customer') {
                ticketCategory = draft.ticketCategory;
                applied = true;
            }
            if (draft.buildSource === 'stock' || draft.buildSource === 'customer') {
                buildSource = draft.buildSource;
                applied = true;
            }
            if (typeof draft.customerDroppedOffSigned === 'boolean') {
                customerDroppedOffSigned = draft.customerDroppedOffSigned;
                if (applyToDom && typeof dropOffCheckbox !== 'undefined' && dropOffCheckbox) {
                    dropOffCheckbox.checked = Boolean(customerDroppedOffSigned);
                }
                applied = true;
            }
            if (Array.isArray(draft.editedKeys)) {
                draft.editedKeys.forEach((k) => {
                    if (k && typeof k === 'string') userEditedKeys.add(k);
                });
            }
            const savedFields = draft.fields && typeof draft.fields === 'object' ? draft.fields : {};
            const restoredKeys = [];
            Object.entries(savedFields).forEach(([k, val]) => {
                if (!k || k.startsWith('__') || k === 'ticketId') return;
                userEditedKeys.add(k);
                if (k === 'disclaimers') {
                    const cleanList = Array.isArray(val)
                        ? val.filter((dk) => VALID_DISCLAIMER_KEYS.has(dk))
                        : [];
                    unifiedValues.disclaimers = Array.from(new Set(cleanList));
                } else if (k === 'equipmentItems') {
                    unifiedValues.equipmentItems = Array.isArray(val) && val.length > 0
                        ? sanitizeEquipmentItems(val)
                        : null;
                } else if (k === 'buildParts') {
                    const cleanParts = sanitizeBuildParts(val);
                    unifiedValues.buildParts = cleanParts.length > 0
                        ? cleanParts
                        : [{ part: '', serial: '', qty: '', price: '', extended: '' }];
                } else if (k === 'warranty' || k === 'hideAttBox' || k === 'hasCrmChargeForm') {
                    unifiedValues[k] = Boolean(val);
                } else {
                    unifiedValues[k] = val !== undefined && val !== null ? String(val) : '';
                }
                restoredKeys.push(k);
                applied = true;
            });

            if (applyToDom) {
                restoredKeys.forEach((k) => {
                    if (k === 'disclaimers' || k === 'equipmentItems' || k === 'buildParts' || k === 'diagnosticFee' || k === 'serviceCharge' || k === 'chargeNote' || k === 'hasCrmChargeForm' || k === 'hideAttBox') {
                        return;
                    }
                    if (typeof applyFieldToDom === 'function') applyFieldToDom(k, unifiedValues[k]);
                });
                if (typeof syncDropdownCheckboxesFromValues === 'function') syncDropdownCheckboxesFromValues(false);
                if (typeof fieldsEl !== 'undefined' && fieldsEl && typeof fieldsEl._refreshEquipmentEditor === 'function') {
                    fieldsEl._refreshEquipmentEditor();
                }
                if (typeof fieldsEl !== 'undefined' && fieldsEl && typeof fieldsEl._updateTransferStatus === 'function') {
                    fieldsEl._updateTransferStatus();
                }
                if (typeof fieldsEl !== 'undefined' && fieldsEl && typeof fieldsEl._refreshTriChecks === 'function') {
                    fieldsEl._refreshTriChecks();
                }
                if (typeof refreshCategoryUi === 'function') refreshCategoryUi();
                if (typeof renderSendBarState === 'function') renderSendBarState();
                if (typeof refreshPrintDisclaimerHint === 'function') refreshPrintDisclaimerHint();
                if (typeof refreshSummaryStrip === 'function') refreshSummaryStrip();
            }
            return applied;
        }

        const startupDraft = getTicketDraft(getDraftStorageKey(lastCrmSnapshot));
        if (startupDraft) {
            applySavedTicketDraft(startupDraft, false);
        }

        let menuPos = loadMenuPos();
        const wrapper = makePopoverWrapper('tm-create-wrapper', {
            top: menuPos.top + 'px',
            left: menuPos.left + 'px',
            right: 'auto',
        });
        const shadow = wrapper.attachShadow({ mode: 'open' });
        const createCss = BASE_CSS + `
            .box {
                width: 560px;
                max-width: calc(100vw - 24px);
                max-height: calc(100vh - 24px);
                display: flex;
                flex-direction: column;
                transform-origin: top left;
                position: relative;
            }
            .box.collapsed { width: auto; min-width: 288px; }
            .mini-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 9px 12px;
                background: var(--th-surface, #202025);
                cursor: grab;
                user-select: none;
                touch-action: none;
            }
            .mini-bar.dragging { cursor: grabbing; }
            .drag-grip { color: var(--th-muted, #a1a1aa); font-size: 14px; line-height: 1; letter-spacing: -1px; opacity: 0.78; }
            .mini-info { display: flex; align-items: center; gap: 7px; padding: 3px 6px 3px 2px; border-radius: 6px; min-width: 0; flex: 1; }
            .mini-info:hover { background: var(--th-hover, rgba(255,255,255,0.06)); }
            .mini-title { font-weight: 600; font-size: 13px; color: var(--th-text, #f4f4f5); white-space: nowrap; }
            .ticket-id-badge {
                font-size: 14.5px;
                font-weight: 800;
                letter-spacing: 0.03em;
                color: var(--th-accent-text, #fde68a);
                font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                font-variant-numeric: tabular-nums;
                white-space: nowrap;
            }
            .mini-owner-pill {
                font-size: 10.5px;
                font-weight: 600;
                padding: 2px 6px;
                border-radius: 5px;
                border: 1px solid rgba(245, 158, 11, 0.55);
                background: rgba(245, 158, 11, 0.16);
                color: #fcd34d;
                white-space: nowrap;
                max-width: 145px;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .mini-owner-pill[hidden] { display: none; }
            .mini-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
            .mini-actions button { padding: 5px 10px; font-size: 12px; }
            .popout-body { display: flex; flex-direction: column; flex: 1; min-height: 0; border-top: 1px solid var(--th-line, rgba(255,255,255,0.08)); }
            .box.collapsed .popout-body { display: none; }

            .cat-switcher-wrap {
                padding: 8px 14px;
                background: var(--th-surface, #202025);
                border-bottom: 1px solid var(--th-line, rgba(255,255,255,0.08));
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .cat-bar {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
            }
            .cat-btn {
                padding: 6px 10px;
                font-size: 12px;
                font-weight: 600;
                text-align: center;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid var(--th-line);
                background: var(--th-input-bg);
                color: var(--th-muted);
            }
            .cat-btn.active {
                background: var(--th-accent, #f5c451);
                color: var(--th-accent-fg, #141416);
                border-color: var(--th-accent, #f5c451);
            }
            .build-source-bar {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
                padding: 3px;
                border-radius: var(--th-btn-radius, 7px);
                background: var(--th-input-bg);
                border: 1px solid var(--th-line);
            }
            .build-source-bar[hidden] { display: none; }
            .build-source-btn {
                padding: 4.5px 8px;
                font-size: 11px;
                font-weight: 600;
                border: 1px solid transparent;
                background: transparent;
                color: var(--th-muted);
            }
            .build-source-btn.active {
                background: var(--th-accent-soft);
                color: var(--th-accent-text);
                border-color: var(--th-accent-border);
            }

            .ticket-summary-strip {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 8px 14px;
                background: var(--th-surface-alt, rgba(0, 0, 0, 0.24));
                border-bottom: 1px solid var(--th-line, rgba(255,255,255,0.08));
            }
            .summary-main { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
            .summary-customer { font-size: 12.5px; font-weight: 700; color: var(--th-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .summary-sub { font-size: 11px; color: var(--th-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .summary-badges { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
            .summary-tag {
                font-family: ui-monospace, Menlo, monospace;
                font-size: 10.5px;
                font-weight: 600;
                padding: 3px 7px;
                border-radius: 6px;
                border: 1px solid var(--th-line);
                background: var(--th-input-bg);
                color: var(--th-text);
                white-space: nowrap;
                cursor: pointer;
                transition: border-color 0.14s ease, background 0.14s ease, transform 0.12s ease;
            }
            .summary-tag:hover { border-color: var(--th-accent-border); background: var(--th-hover); transform: translateY(-0.5px); }
            .summary-tag.ok { border-color: rgba(52, 211, 153, 0.5); color: #34d399; background: rgba(16, 185, 129, 0.1); }
            .summary-tag.transfer { border-color: var(--th-accent-border); color: var(--th-accent-text); background: var(--th-accent-soft); }

            /* Interactive Section Tabs & Tools Dropdown Menu */
            .menu-tabs-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 7px 14px;
                background: var(--th-surface, #202025);
                border-bottom: 1px solid var(--th-line, rgba(255,255,255,0.08));
                position: relative;
                z-index: 6;
            }
            .menu-tabs-bar[hidden] { display: none; }
            .menu-tabs-group {
                display: flex;
                align-items: center;
                gap: 5px;
                flex: 1;
                min-width: 0;
            }
            .menu-tab-btn {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 5px 9px;
                font-size: 11.5px;
                font-weight: 600;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid transparent;
                background: transparent;
                color: var(--th-muted);
                white-space: nowrap;
                cursor: pointer;
                transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
            }
            .menu-tab-btn:hover { background: var(--th-hover); color: var(--th-text); }
            .menu-tab-btn.active {
                background: var(--th-accent-soft);
                color: var(--th-accent-text);
                border-color: var(--th-accent-border);
            }
            .tab-badge {
                font-family: ui-monospace, Menlo, monospace;
                font-size: 9.5px;
                font-weight: 700;
                padding: 1px 5px;
                border-radius: 999px;
                border: 1px solid var(--th-line);
                background: var(--th-input-bg);
                color: var(--th-muted);
            }
            .menu-tab-btn.active .tab-badge {
                border-color: var(--th-accent-border);
                color: var(--th-accent-text);
            }
            .tab-badge.ok { border-color: rgba(52, 211, 153, 0.5); color: #34d399; background: rgba(16, 185, 129, 0.12); }
            .tools-dropdown-wrap { position: relative; flex-shrink: 0; }
            .tools-dropdown-btn {
                padding: 5px 9px;
                font-size: 11.5px;
                font-weight: 600;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid var(--th-line);
                background: var(--th-input-bg);
                color: var(--th-text);
                cursor: pointer;
                white-space: nowrap;
            }
            .tools-dropdown-btn:hover, .tools-dropdown-btn.open {
                border-color: var(--th-accent-border);
                background: var(--th-accent-soft);
                color: var(--th-accent-text);
            }
            .tools-dropdown-menu {
                position: absolute;
                right: 0;
                top: calc(100% + 5px);
                width: 224px;
                padding: 5px;
                border-radius: var(--th-btn-radius, 8px);
                border: 1px solid var(--th-accent-border);
                background: var(--th-solid-bg, var(--th-surface, #1e1e24));
                box-shadow: var(--th-shadow, 0 14px 36px rgba(0, 0, 0, 0.55));
                display: flex;
                flex-direction: column;
                gap: 2px;
                z-index: 30;
            }
            .tools-dropdown-menu[hidden] { display: none; }
            .tools-menu-item {
                width: 100%;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 6.5px 8px;
                font-size: 11.5px;
                font-weight: 500;
                text-align: left;
                border: none;
                border-radius: 6px;
                background: transparent;
                color: var(--th-text);
                cursor: pointer;
            }
            .tools-menu-item:hover { background: var(--th-hover); color: var(--th-accent-text); }
            .tools-menu-meta {
                font-family: ui-monospace, Menlo, monospace;
                font-size: 10px;
                color: var(--th-muted);
            }
            .tools-menu-sep { height: 1px; background: var(--th-line); margin: 3px 4px; }

            .ownership-warn {
                margin: 9px 14px 2px;
                padding: 8px 11px;
                border-radius: var(--th-btn-radius);
                border: 1px solid rgba(245, 158, 11, 0.6);
                background: rgba(245, 158, 11, 0.14);
                color: #fde68a;
                font-size: 11.5px;
                line-height: 1.35;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .ownership-warn[hidden] { display: none; }
            .ownership-avatar {
                width: 20px;
                height: 20px;
                border-radius: 999px;
                object-fit: cover;
                border: 1px solid rgba(245, 158, 11, 0.65);
                flex-shrink: 0;
                background: rgba(0, 0, 0, 0.25);
            }
            .ownership-copy { min-width: 0; }
            .ownership-meta { opacity: 1; font-size: inherit; }
            .ownership-meta strong { font-weight: 700; }

            .scroll-body { overflow-y: auto; flex: 1; min-height: 0; padding-bottom: 8px; }
            .fields {
                padding: 10px 14px 8px;
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 8px 10px;
                align-content: start;
            }
            .field-group-label {
                grid-column: span 2;
                font-size: 10.5px;
                font-weight: 700;
                text-transform: uppercase;
                letter-spacing: 0.08em;
                color: var(--th-accent-text, #fde68a);
                padding-top: 4px;
                padding-bottom: 2px;
                border-bottom: 1px solid var(--th-line, rgba(255,255,255,0.08));
            }
            .field-group-label:first-child { padding-top: 0; }
            .section-divider {
                grid-column: span 2;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                margin-top: 4px;
                padding-top: 9px;
                border-top: 1px dashed var(--th-line, rgba(255,255,255,0.14));
            }
            .section-divider-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
            .section-divider-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--th-accent-text, #fde68a); }
            .transfer-state-label { font-size: 10.5px; color: var(--th-muted, #a1a1aa); }
            .transfer-state-label.active { color: var(--th-accent-text, #fde68a); font-weight: 600; }
            .section-divider-actions { display: flex; align-items: center; gap: 6px; }
            .clear-transfer-btn { padding: 3px 8px; font-size: 11px; color: var(--th-muted, #a1a1aa); }
            .clear-transfer-btn[hidden] { display: none; }
            .transfer-toggle-btn {
                padding: 4px 10px; font-size: 11.5px; font-weight: 600;
                color: var(--th-accent-fg, #141416); border-color: var(--th-accent, #f5c451); background: var(--th-accent, #f5c451);
            }
            .transfer-toggle-btn.is-open { color: #ffffff; border-color: #b91c1c; background: #dc2626; }
            .transfer-desc { grid-column: span 2; font-size: 11px; color: var(--th-muted, #a1a1aa); margin-top: -3px; }
            .field-row { display: flex; flex-direction: column; gap: 3.5px; min-width: 0; }
            .field-row.full { grid-column: span 2; }
            .field-row.transfer-field[hidden] { display: none; }
            .field-label-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
            .field-row > label, .field-label-row > label { font-size: 11px; font-weight: 600; color: var(--th-muted, #a1a1aa); letter-spacing: 0.01em; }
            .swap-btn { padding: 1px 6px; font-size: 10.5px; color: var(--th-accent-text, #fde68a); border-color: var(--th-accent-border); background: var(--th-accent-soft); }
            .switch-row { flex-direction: row; align-items: center; justify-content: space-between; padding: 6px 10px; border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); background: var(--th-input-bg); }
            .switch-label-wrap label { font-size: 12px; font-weight: 500; color: var(--th-text); }
            .switch-btn { display: inline-flex; align-items: center; gap: 8px; border: none; background: transparent; padding: 0; color: var(--th-text); }
            .switch-state { font-size: 11.5px; font-weight: 600; min-width: 24px; text-align: right; color: var(--th-muted); }
            .switch-btn.is-on .switch-state { color: #34d399; }
            .switch-track { position: relative; display: inline-flex; align-items: center; width: 38px; height: 20px; border-radius: 999px; background: rgba(161, 161, 170, 0.35); border: 1px solid var(--th-line); transition: background 0.16s ease; }
            .switch-btn.is-on .switch-track { background: #059669; border-color: #047857; }
            .switch-thumb { width: 14px; height: 14px; border-radius: 999px; background: #ffffff; transform: translateX(2px); transition: transform 0.16s ease; }
            .switch-btn.is-on .switch-thumb { transform: translateX(20px); }
            .tri-check-row { grid-column: span 2; display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); background: var(--th-input-bg); }
            .tri-check-label { font-size: 12px; font-weight: 500; color: var(--th-text); line-height: 1.25; }
            .tri-check-group { display: inline-flex; align-items: center; gap: 3px; padding: 2px; border-radius: 6px; border: 1px solid var(--th-line); background: var(--th-surface, #1b1b20); flex-shrink: 0; }
            .tri-check-btn { padding: 3px 8px; min-height: 22px; font-size: 11px; font-weight: 600; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--th-muted); cursor: pointer; line-height: 1.2; transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease; }
            .tri-check-btn:hover { color: var(--th-text); background: var(--th-hover); }
            .tri-check-btn.active[data-tri-opt="yes"] { background: rgba(16, 185, 129, 0.2); border-color: rgba(52, 211, 153, 0.55); color: #34d399; }
            .tri-check-btn.active[data-tri-opt="no"] { background: rgba(244, 63, 94, 0.2); border-color: rgba(251, 113, 133, 0.55); color: #fda4af; }
            .tri-check-btn.active[data-tri-opt="blank"] { background: var(--th-accent-soft, rgba(245, 196, 81, 0.16)); border-color: var(--th-accent-border, rgba(245, 196, 81, 0.45)); color: var(--th-accent-text, #fde68a); }
            .branch-warn { font-size: 10.5px; color: #f87171; }
            .branch-warn[hidden] { display: none; }
            .field-row input[type="text"], .field-row select, .field-row textarea, .panel-select {
                width: 100%; background: var(--th-input-bg, #232329); color: var(--th-text, #f4f4f5);
                border: 1px solid var(--th-line, rgba(255,255,255,0.12)); border-radius: var(--th-btn-radius, 7px);
                padding: 6.5px 9px; font: inherit; font-size: 12.5px; line-height: 1.35; resize: vertical;
                transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
            }
            .field-row select option, .panel-select option { background: var(--th-solid-bg, var(--th-bg, #1c1c1c)); color: var(--th-text, #f4f4f5); }
            .field-row input[type="text"]:focus, .field-row select:focus, .field-row textarea:focus, .panel-select:focus {
                outline: none; border-color: var(--th-accent); background: var(--th-input-focus-bg);
                box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18));
            }
            .field-row input.price-input { font-family: ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; font-weight: 600; color: var(--th-accent-text); }
            .disclaimer-dropdown { position: relative; }
            .disclaimer-dropdown-btn { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--th-input-bg); color: var(--th-text); border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); padding: 7px 9px; text-align: left; font-weight: 400; }
            .disclaimer-dropdown-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
            .disclaimer-dropdown-label.placeholder { color: var(--th-muted); }
            .disclaimer-dropdown-menu { margin-top: 5px; background: var(--th-surface); border: 1px solid var(--th-accent-border); border-radius: var(--th-btn-radius); padding: 5px; display: flex; flex-direction: column; gap: 3px; }
            .disclaimer-dropdown-menu[hidden] { display: none; }
            .disclaimer-menu-bar {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                padding: 3px 7px 5px; margin-bottom: 2px; border-bottom: 1px solid var(--th-line);
            }
            .disclaimer-menu-cat {
                font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
                color: var(--th-accent-text, #fde68a);
            }
            .disclaimer-menu-all-btn {
                padding: 2px 7px; font-size: 10px; font-weight: 600;
                border-radius: 5px; border: 1px solid var(--th-line);
                background: var(--th-input-bg); color: var(--th-muted); cursor: pointer;
            }
            .disclaimer-menu-all-btn:hover { color: var(--th-text); border-color: var(--th-accent-border); }
            .disclaimer-dropdown-option { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
            .disclaimer-dropdown-option:hover { background: var(--th-hover); }
            .disclaimer-dropdown-option input[type="checkbox"] { margin: 2px 0 0; accent-color: var(--th-accent); }
            .disclaimer-option-text { display: flex; flex-direction: column; gap: 1px; }
            .disclaimer-option-title { font-size: 12px; font-weight: 500; }
            .disclaimer-option-desc { font-size: 10.5px; color: var(--th-muted); }

            .panel-card {
                margin: 6px 14px;
                padding: 10px 11px;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid var(--th-line, rgba(255,255,255,0.12));
                background: var(--th-input-bg, #232329);
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
            .panel-title { font-size: 11.5px; font-weight: 600; color: var(--th-text, #f4f4f5); }
            .panel-meta { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: var(--th-muted, #a1a1aa); }
            .panel-meta.ok { color: #34d399; }

            /* Autoscale Launcher Strip inside Ticket Popup */
            .autoscale-launcher-card {
                margin: 6px 14px;
                padding: 9px 11px;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.35));
                background: var(--th-accent-soft, rgba(245, 196, 81, 0.1));
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
            }
            .autoscale-launcher-info { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
            .autoscale-launcher-title { font-size: 11.5px; font-weight: 700; color: var(--th-text); }
            .autoscale-launcher-sub { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: var(--th-muted); }
            .autoscale-launcher-sub.ok { color: #34d399; }

            /* Signature Slots Grid */
            .sig-slots-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
            .sig-slot-card {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
                padding: 6px 8px;
                border-radius: 6px;
                border: 1px solid var(--th-line);
                background: var(--th-surface, #1b1b20);
            }
            .sig-slot-card.is-signed { border-color: rgba(52, 211, 153, 0.45); background: rgba(16, 185, 129, 0.08); }
            .sig-slot-info { min-width: 0; display: flex; flex-direction: column; }
            .sig-slot-name { font-size: 11px; font-weight: 600; color: var(--th-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sig-slot-state { font-family: ui-monospace, Menlo, monospace; font-size: 10px; color: var(--th-muted); }
            .sig-slot-card.is-signed .sig-slot-state { color: #34d399; }
            .sig-retry-btn { padding: 3px 7px; font-size: 10.5px; }

            .sig-bridge-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
            .sig-port-input {
                width: 78px; background: var(--th-surface, #1b1b20); color: var(--th-text);
                border: 1px solid var(--th-line); border-radius: var(--th-btn-radius);
                padding: 4.5px 7px; font-family: ui-monospace, Menlo, monospace; font-size: 11.5px;
            }
            .sig-bridge-controls button { padding: 5px 9px; font-size: 11px; }
            .sig-bridge-controls button[hidden] { display: none; }

            .drop-off-signed-check {
                display: flex;
                align-items: flex-start;
                gap: 8px;
                padding: 7px 9px;
                border-radius: 6px;
                border: 1px solid var(--th-line);
                background: var(--th-surface, #1b1b20);
                cursor: pointer;
                transition: border-color 0.15s ease, background 0.15s ease;
                user-select: none;
            }
            .drop-off-signed-check:hover {
                border-color: var(--th-accent-border, rgba(245, 196, 81, 0.35));
            }
            .drop-off-signed-check.is-checked {
                border-color: rgba(52, 211, 153, 0.55);
                background: rgba(16, 185, 129, 0.1);
            }
            .drop-off-signed-check.needs-photo {
                border-color: rgba(245, 158, 11, 0.6);
                background: rgba(245, 158, 11, 0.12);
            }
            .drop-off-signed-check input[type="checkbox"] {
                margin: 2px 0 0;
                accent-color: #10b981;
                cursor: pointer;
                flex-shrink: 0;
            }
            .drop-off-signed-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
            .drop-off-signed-title { font-size: 11.5px; font-weight: 600; color: var(--th-text); line-height: 1.25; }
            .drop-off-signed-check.is-checked .drop-off-signed-title { color: #34d399; }
            .drop-off-signed-check.needs-photo .drop-off-signed-title { color: #fcd34d; }
            .drop-off-signed-sub { font-size: 10px; color: var(--th-muted); line-height: 1.25; }
            .drop-off-signed-check.needs-photo .drop-off-signed-sub { color: #fde68a; }

            .chat-msg-box {
                display: flex;
                flex-direction: column;
                gap: 4px;
                padding: 7px 9px;
                border-radius: 6px;
                border: 1px solid var(--th-line);
                background: var(--th-surface, #1b1b20);
            }
            .chat-msg-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            .chat-msg-label {
                font-size: 11px;
                font-weight: 600;
                color: var(--th-text);
            }
            .chat-msg-actions {
                display: inline-flex;
                align-items: center;
                gap: 6px;
            }
            .chat-msg-reset-btn {
                padding: 2px 7px;
                font-size: 10.5px;
            }
            .chat-msg-reset-btn[hidden] { display: none; }
            .chat-msg-textarea {
                width: 100%;
                box-sizing: border-box;
                background: var(--th-input-bg, #232329);
                color: var(--th-text, #f4f4f5);
                border: 1px solid var(--th-line);
                border-radius: 6px;
                padding: 6px 8px;
                font: inherit;
                font-size: 11.5px;
                line-height: 1.35;
                resize: vertical;
                min-height: 54px;
            }
            .chat-msg-textarea:focus {
                outline: none;
                border-color: var(--th-accent);
                background: var(--th-input-focus-bg);
                box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18));
            }
            .send-bar { display: flex; align-items: center; gap: 6px; margin-top: 2px; }
            .send-bar button[data-sig-act="chat"] { flex: 1; }
            .send-bar button[data-sig-act="cancel-send"][hidden] { display: none; }

            /* Collapsible Diagnostics */
            .diag-details {
                margin: 6px 14px 4px;
                border-radius: var(--th-btn-radius);
                border: 1px solid var(--th-line);
                background: rgba(0, 0, 0, 0.14);
                overflow: hidden;
            }
            .diag-details summary {
                list-style: none;
                cursor: pointer;
                padding: 6px 10px;
                font-size: 10.5px;
                color: var(--th-muted);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                user-select: none;
            }
            .diag-details summary::-webkit-details-marker { display: none; }
            .diag-body {
                padding: 6px 10px 8px;
                border-top: 1px solid var(--th-line);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                font-size: 10.5px;
            }
            .sync-mode-btns { display: inline-flex; gap: 4px; }
            .sync-mode-btn { padding: 3px 7px; font-size: 10.5px; }
            .sync-mode-btn.active { background: var(--th-accent); color: var(--th-accent-fg); border-color: var(--th-accent); font-weight: 600; }

            .note { font-size: 11px; color: var(--th-muted, #71717a); padding: 6px 14px 2px; border-top: 1px solid var(--th-line); }
            .print-disclaimer-hint {
                margin: 4px 14px 4px; padding: 6px 9px; border-radius: var(--th-btn-radius);
                border: 1px solid var(--th-line); background: var(--th-input-bg);
                color: var(--th-muted); font-size: 11px; line-height: 1.35;
            }
            .print-disclaimer-hint.warn { border-color: var(--th-accent-border); background: var(--th-accent-soft); color: var(--th-accent-text); }
            .foot { display: flex; gap: 8px; padding: 10px 14px; background: var(--th-surface, #202025); border-top: 1px solid var(--th-line); }
            .foot button { flex: 1; font-size: 12px; padding: 7px 8px; }

            /* Overlay Modals (Print Check & View Signatures) */
            .modal-overlay {
                position: absolute; inset: 0; z-index: 25;
                background: rgba(10, 10, 14, 0.84); backdrop-filter: blur(3px);
                display: flex; align-items: center; justify-content: center; padding: 14px;
            }
            .modal-overlay[hidden] { display: none; }
            .modal-card {
                width: 100%; max-height: 100%; display: flex; flex-direction: column;
                background: var(--th-solid-bg, var(--th-bg, #17171a)); color: var(--th-text);
                border: 1px solid var(--th-accent-border); border-radius: var(--th-radius);
                box-shadow: var(--th-shadow); overflow: hidden;
            }
            .modal-head {
                padding: 10px 13px; background: var(--th-accent-soft);
                border-bottom: 1px solid var(--th-line);
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
            }
            .modal-title { font-size: 13px; font-weight: 700; color: var(--th-accent-text); }
            .modal-sub { font-size: 11px; color: var(--th-text); opacity: 0.9; padding: 8px 13px 0; }
            .modal-body { padding: 10px 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
            .modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 9px 13px; background: var(--th-surface); border-top: 1px solid var(--th-line); }

            .sig-view-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .sig-view-card {
                border: 1px solid var(--th-line); border-radius: 8px; padding: 8px;
                background: var(--th-surface); display: flex; flex-direction: column; gap: 6px;
            }
            .sig-view-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; font-weight: 600; }
            .sig-view-canvas-box {
                height: 82px; border-radius: 6px; background: #ffffff;
                border: 1px solid #d4d4d8; display: flex; align-items: center; justify-content: center;
                overflow: hidden; position: relative;
            }
            .sig-view-canvas-box img { max-width: 94%; max-height: 74px; object-fit: contain; }
            .sig-view-empty { font-size: 11px; color: #71717a; font-style: italic; }
            .sig-view-actions { display: flex; gap: 6px; }
            .sig-view-actions button { flex: 1; padding: 4px 7px; font-size: 11px; }

            .print-guard-opt {
                display: flex; align-items: flex-start; gap: 8px; padding: 7px 9px;
                border-radius: var(--th-btn-radius); border: 1px solid var(--th-line); background: var(--th-input-bg); cursor: pointer;
            }
            .print-guard-opt input { margin-top: 2px; accent-color: var(--th-accent); }
            .print-guard-opt-title { font-size: 12px; font-weight: 600; }
            .print-guard-opt-desc { font-size: 10.5px; color: var(--th-muted); }

            .email-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .email-field { display: flex; flex-direction: column; gap: 3px; }
            .email-field.full { grid-column: 1 / -1; }
            .email-field label { font-size: 10.5px; font-weight: 600; color: var(--th-muted); text-transform: uppercase; letter-spacing: 0.04em; }
            .email-field input, .email-field select, .email-field textarea {
                width: 100%; background: var(--th-input-bg); color: var(--th-text);
                border: 1px solid var(--th-line); border-radius: var(--th-btn-radius);
                padding: 6px 8px; font: inherit; font-size: 12px; box-sizing: border-box;
            }
            .email-field textarea { min-height: 92px; resize: vertical; line-height: 1.35; }
            .email-field input:focus, .email-field select:focus, .email-field textarea:focus { outline: none; border-color: var(--th-accent); }
            .email-hint { font-size: 11px; color: var(--th-muted); line-height: 1.35; background: var(--th-surface); border: 1px solid var(--th-line); border-radius: var(--th-btn-radius); padding: 7px 9px; }

            /* Build Parts & Stock Multi-Page Queue */
            .parts-editor-wrap { display: flex; flex-direction: column; gap: 5px; }
            .parts-editor-row {
                display: grid;
                grid-template-columns: 1.55fr 0.95fr 0.44fr 0.72fr 0.8fr 24px;
                gap: 5px;
                align-items: center;
            }
            .parts-editor-row input {
                width: 100%;
                min-width: 0;
                background: var(--th-surface, #1b1b20);
                color: var(--th-text, #f4f4f5);
                border: 1px solid var(--th-line, rgba(255,255,255,0.12));
                border-radius: 6px;
                padding: 5px 6px;
                font: inherit;
                font-size: 11.5px;
                transition: border-color 0.15s ease, box-shadow 0.15s ease;
            }
            .parts-editor-row input.parts-qty-input { text-align: center; }
            .parts-editor-row input.parts-num-input { text-align: right; font-variant-numeric: tabular-nums; }
            .parts-editor-row input.parts-ext-input {
                text-align: right;
                font-variant-numeric: tabular-nums;
                background: var(--th-input-bg, rgba(0, 0, 0, 0.22));
                color: var(--th-accent-text, #fde68a);
                font-weight: 600;
                cursor: default;
            }
            .parts-editor-row input:focus { outline: none; border-color: var(--th-accent); box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18)); }
            .parts-remove-btn {
                width: 24px;
                padding: 4px 0;
                font-size: 11px;
                color: var(--th-muted);
                line-height: 1;
                text-align: center;
            }
            .parts-remove-btn:hover:not(:disabled),
            .stock-slot-btns [data-slot-act="del"]:hover:not(:disabled) {
                background: rgba(239, 68, 68, 0.16);
                border-color: rgba(248, 113, 113, 0.55);
                color: #fca5a5;
            }
            .parts-editor-head {
                display: grid;
                grid-template-columns: 1.55fr 0.95fr 0.44fr 0.72fr 0.8fr 24px;
                gap: 5px;
                font-size: 10px;
                font-weight: 600;
                text-transform: uppercase;
                color: var(--th-muted);
                padding: 0 2px;
            }
            .parts-editor-head.has-scanner,
            .parts-editor-row.has-scanner {
                grid-template-columns: 1.32fr 1.34fr 0.38fr 0.66fr 0.72fr 22px;
            }
            .stock-serial-row,
            .parts-serial-wrap {
                display: flex;
                align-items: center;
                gap: 3px;
                min-width: 0;
            }
            .stock-serial-row input,
            .parts-serial-wrap input {
                flex: 1;
                min-width: 0;
            }
            .scan-barcode-btn {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 3px;
                flex-shrink: 0;
                height: 27px;
                padding: 0 6px;
                border-radius: 6px;
                border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.45));
                background: var(--th-accent-soft, rgba(245, 196, 81, 0.14));
                color: var(--th-accent-text, #fde68a);
                cursor: pointer;
                font-size: 10.5px;
                font-weight: 600;
                line-height: 1;
                transition: filter 0.14s ease, border-color 0.14s ease, background 0.14s ease;
            }
            .parts-serial-wrap .scan-barcode-btn {
                width: 22px;
                height: 24px;
                padding: 0;
            }
            .scan-barcode-btn:hover {
                filter: brightness(1.1);
                border-color: var(--th-accent, #f5c451);
            }
            .stock-inline-barcode {
                margin-top: 4px;
                background: #ffffff;
                border: 1px solid rgba(255, 255, 255, 0.22);
                border-radius: 6px;
                padding: 4px 6px 3px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                transition: transform 0.12s ease, box-shadow 0.12s ease;
            }
            .stock-inline-barcode[hidden] { display: none; }
            .stock-inline-barcode:hover {
                box-shadow: 0 0 0 2px var(--th-accent-border, rgba(245, 196, 81, 0.55));
            }
            .stock-inline-barcode svg {
                display: block;
                width: 100%;
                max-width: 240px;
                height: 36px;
            }
            .parts-totals-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 6px 10px;
                padding-top: 6px;
                margin-top: 2px;
                border-top: 1px dashed var(--th-line, rgba(255,255,255,0.12));
                font-family: ui-monospace, Menlo, monospace;
                font-variant-numeric: tabular-nums;
                font-size: 10.8px;
                color: var(--th-muted);
            }
            .parts-totals-bar strong { color: var(--th-accent-text, #fde68a); font-weight: 700; }
            .parts-fees-grid {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 8px;
                padding-top: 4px;
            }
            .parts-fee-field, .parts-note-field {
                display: flex;
                flex-direction: column;
                gap: 3px;
            }
            .parts-fee-field label, .parts-note-field label {
                font-size: 10px;
                font-weight: 600;
                text-transform: uppercase;
                letter-spacing: 0.04em;
                color: var(--th-muted);
            }
            .parts-fee-field input, .parts-note-field textarea {
                width: 100%;
                background: var(--th-surface, #1b1b20);
                color: var(--th-text, #f4f4f5);
                border: 1px solid var(--th-line, rgba(255,255,255,0.12));
                border-radius: 6px;
                padding: 5px 7px;
                font: inherit;
                font-size: 11.5px;
            }
            .parts-fee-field input {
                text-align: right;
                font-family: ui-monospace, Menlo, monospace;
                font-variant-numeric: tabular-nums;
            }
            .parts-note-field textarea { resize: vertical; min-height: 36px; }
            .parts-fee-field input:focus, .parts-note-field textarea:focus {
                outline: none;
                border-color: var(--th-accent);
                box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18));
            }
            .parts-head-actions { display: inline-flex; align-items: center; gap: 6px; }
            .parts-sync-pill {
                font-family: ui-monospace, Menlo, monospace;
                font-size: 10px;
                font-weight: 600;
                padding: 2px 6px;
                border-radius: 999px;
                border: 1px solid var(--th-line);
                color: var(--th-muted);
            }
            .parts-sync-pill.synced {
                border-color: rgba(52, 211, 153, 0.5);
                background: rgba(16, 185, 129, 0.12);
                color: #34d399;
            }
            .build-parts-body[hidden] { display: none; }
            .stock-cost-label-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            .stock-cost-auto-tag {
                font-size: 9.5px;
                font-weight: 700;
                text-transform: uppercase;
                letter-spacing: 0.05em;
                color: #34d399;
            }
            .stock-cost-auto-tag[hidden] { display: none; }
            .stock-cost-sync-btn {
                padding: 1px 6px;
                font-size: 10px;
                font-weight: 600;
                border-radius: 5px;
                border-color: var(--th-accent-border);
                color: var(--th-accent-text);
            }
            .stock-cost-sync-btn[hidden] { display: none; }
            .stock-build-panel { display: flex; flex-direction: column; gap: 10px; padding: 10px 14px 8px; }
            .stock-build-panel[hidden] { display: none; }
            .stock-section-card {
                padding: 10px 11px;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid var(--th-line, rgba(255,255,255,0.12));
                background: var(--th-surface-alt, rgba(0, 0, 0, 0.16));
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .stock-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
            .stock-id-row { display: flex; gap: 5px; align-items: center; }
            .stock-id-row input { flex: 1; font-family: ui-monospace, Menlo, monospace; font-weight: 700; color: var(--th-accent-text); }
            .stock-id-gen-btn { padding: 6px 8px; font-size: 11px; }
            .stock-queue-card {
                margin: 0;
                padding: 10px 11px;
                border-radius: var(--th-btn-radius, 7px);
                border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.35));
                background: var(--th-surface-alt, rgba(0, 0, 0, 0.24));
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .stock-queue-actions { display: flex; flex-wrap: wrap; gap: 6px; }
            .stock-queue-actions button { font-size: 11.5px; padding: 5px 9px; }
            .stock-queue-actions .stock-add-btn { flex: 1; }
            .stock-queue-search-row { display: flex; align-items: center; }
            .stock-queue-search-row[hidden] { display: none; }
            .stock-queue-search-row input {
                width: 100%;
                background: var(--th-surface, #1b1b20);
                color: var(--th-text, #f4f4f5);
                border: 1px solid var(--th-line, rgba(255,255,255,0.12));
                border-radius: 6px;
                padding: 5.5px 9px;
                font: inherit;
                font-size: 11.5px;
            }
            .stock-queue-search-row input:focus { outline: none; border-color: var(--th-accent); box-shadow: 0 0 0 2px var(--th-accent-soft, rgba(245, 196, 81, 0.18)); }
            .stock-pages-list { display: flex; flex-direction: column; gap: 8px; }
            .stock-page-group {
                border: 1px solid var(--th-line);
                border-radius: 7px;
                background: var(--th-input-bg);
                padding: 7px 8px;
                display: flex;
                flex-direction: column;
                gap: 5px;
            }
            .stock-page-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                font-size: 10.5px;
                font-weight: 700;
                text-transform: uppercase;
                letter-spacing: 0.05em;
                color: var(--th-accent-text);
            }
            .stock-page-head-right {
                display: inline-flex;
                align-items: center;
                gap: 6px;
            }
            .stock-slot-pips { display: inline-flex; align-items: center; gap: 3px; }
            .stock-slot-pip {
                width: 10px;
                height: 6px;
                border-radius: 2px;
                border: 1px solid var(--th-line);
                background: transparent;
            }
            .stock-slot-pip.filled {
                background: #34d399;
                border-color: #10b981;
            }
            .stock-slot-item {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 6px 8px;
                border-radius: 6px;
                border: 1px solid var(--th-line);
                background: var(--th-surface, #1b1b20);
                transition: border-color 0.14s ease, background 0.14s ease;
            }
            .stock-slot-item:hover {
                border-color: var(--th-accent-border, rgba(245, 196, 81, 0.35));
            }
            .stock-slot-item.editing {
                border-color: var(--th-accent);
                background: var(--th-accent-soft);
            }
            .stock-slot-info { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
            .stock-slot-main { font-size: 11.5px; font-weight: 600; color: var(--th-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .stock-slot-sub { font-size: 10.5px; color: var(--th-muted); font-family: ui-monospace, Menlo, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .stock-slot-btns { display: flex; gap: 4px; flex-shrink: 0; }
            .stock-slot-btns button { padding: 3px 7px; font-size: 10.5px; }
            .stock-empty-msg { font-size: 11px; color: var(--th-muted); line-height: 1.4; padding: 4px 2px; }
            .build-parts-card[hidden], .fields[hidden], .autoscale-launcher-card[hidden], .sig-bridge-row[hidden], .diag-details[hidden], .print-disclaimer-hint[hidden], .note[hidden] { display: none; }
        `;

        const box = document.createElement('div');
        box.className = 'box' + (startExpanded ? '' : ' collapsed');
        box.innerHTML =
            '<div class="mini-bar">' +
                '<div class="mini-info" title="Drag to move · Click to pop out / collapse · Double-click grip to reset">' +
                    '<span class="drag-grip" aria-hidden="true">&#8942;&#8942;</span>' +
                    '<span class="mini-title">Ticket Menu</span>' +
                    '<span class="ticket-id-badge">' + escapeHtml(sessionTicketId) + '</span>' +
                    '<span class="mini-owner-pill" hidden></span>' +
                '</div>' +
                '<div class="mini-actions">' +
                    '<button type="button" data-act="reset-crm" title="Reset manual edits to CRM values">Reset</button>' +
                    '<button type="button" data-act="toggle-pop" class="primary">' + (startExpanded ? 'Hide ▴' : 'Pop Out ▾') + '</button>' +
                '</div>' +
            '</div>' +
            '<div class="popout-body">' +
                '<div class="cat-switcher-wrap">' +
                    '<div class="cat-bar" role="tablist" aria-label="Ticket Category">' +
                        '<button type="button" class="cat-btn" data-cat-btn="customer">Customer Ticket</button>' +
                        '<button type="button" class="cat-btn" data-cat-btn="build">Build Ticket</button>' +
                    '</div>' +
                    '<div class="build-source-bar" hidden role="tablist" aria-label="Build Ticket Source">' +
                        '<button type="button" class="build-source-btn" data-build-src="customer">Customer Name (Full Ticket)</button>' +
                        '<button type="button" class="build-source-btn" data-build-src="stock">From Stock (3 / Page Sheet)</button>' +
                    '</div>' +
                '</div>' +
                '<div class="ticket-summary-strip">' +
                    '<div class="summary-main">' +
                        '<div class="summary-customer">Walk-in Customer</div>' +
                        '<div class="summary-sub">Ready to sync ticket fields</div>' +
                    '</div>' +
                    '<div class="summary-badges">' +
                        '<button type="button" class="summary-tag summary-mode-tag" title="Open Details tab">Service</button>' +
                        '<button type="button" class="summary-tag summary-parts-tag" title="Open Parts &amp; Fees tab">Parts: 0</button>' +
                        '<button type="button" class="summary-tag summary-sig-tag" title="Open Sign &amp; Send tab">0/2 Sigs</button>' +
                    '</div>' +
                '</div>' +
                '<div class="menu-tabs-bar" role="tablist" aria-label="Ticket Menu Sections">' +
                    '<div class="menu-tabs-group">' +
                        '<button type="button" class="menu-tab-btn active" data-menu-tab="details" role="tab" aria-selected="true">Details</button>' +
                        '<button type="button" class="menu-tab-btn" data-menu-tab="parts" role="tab" aria-selected="false">Parts &amp; Fees <span class="tab-badge tab-parts-badge">0</span></button>' +
                        '<button type="button" class="menu-tab-btn" data-menu-tab="sign" role="tab" aria-selected="false">Sign &amp; Send <span class="tab-badge tab-sign-badge">0/2</span></button>' +
                    '</div>' +
                    '<div class="tools-dropdown-wrap">' +
                        '<button type="button" class="tools-dropdown-btn" data-menu-act="toggle-tools" aria-expanded="false">Tools &#9662;</button>' +
                        '<div class="tools-dropdown-menu" hidden>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="jump-crm"><span>Jump to CRM Charges</span><span class="tools-menu-meta">&#8599;</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="autoscale"><span>Autoscale &amp; Photos</span><span class="tools-menu-meta tools-photos-meta">0</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="save-png"><span>Save Form as PNG</span><span class="tools-menu-meta">PNG</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="log-json"><span>Log Entry to JSON Report</span><span class="tools-menu-meta">Sync</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="cycle-autolog"><span>Auto-Log JSON Scope</span><span class="tools-menu-meta tools-autolog-meta">' + escapeHtml(AUTO_LOG_SCOPE_LABELS[getAutoLogScope()] || 'Tech / Me') + '</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="export-json"><span>Export Ticket JSON</span><span class="tools-menu-meta">JSON</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="history"><span>Recent History / Import JSON</span><span class="tools-menu-meta">Restore</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="open-report"><span>Open Chart.js Report</span><span class="tools-menu-meta">&#8599;</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="copy-id"><span>Copy Ticket ID</span><span class="tools-menu-meta">' + escapeHtml(sessionTicketId) + '</span></button>' +
                            '<div class="tools-menu-sep"></div>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="toggle-nocust"><span>Customer Copy</span><span class="tools-menu-meta tools-nocust-meta">' + (getDisableCustomerCopyPref() ? 'Disabled' : 'On (2-Half)') + '</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="toggle-sync"><span>DOM Sync Mode</span><span class="tools-menu-meta tools-sync-meta">' + (syncEngineMode === 'optimized' ? 'Optimized' : 'Legacy') + '</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="changelog"><span>What\'s New / Changelog</span><span class="tools-menu-meta">v' + escapeHtml(getCurrentScriptVersion()) + '</span></button>' +
                            '<button type="button" class="tools-menu-item" data-tool-act="reset-crm"><span>Reset Edits to CRM</span><span class="tools-menu-meta">&#8635;</span></button>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="ownership-warn" hidden></div>' +
                '<div class="scroll-body">' +
                    '<div class="fields"></div>' +
                    '<div class="panel-card build-parts-card" hidden>' +
                        '<div class="panel-head">' +
                            '<span class="panel-title customer-parts-card-title">Parts &amp; Charges</span>' +
                            '<div class="parts-head-actions">' +
                                '<span class="parts-sync-pill" hidden>CRM Synced</span>' +
                                '<button type="button" data-parts-act="jump-crm" style="padding:3px 8px;font-size:11px;" title="Open Parts &amp; charges section in CRM">CRM Form &#8599;</button>' +
                                '<button type="button" data-parts-act="toggle" style="padding:3px 8px;font-size:11px;">Show</button>' +
                                '<button type="button" data-parts-act="add" style="padding:3px 8px;font-size:11px;">+ Add Part</button>' +
                            '</div>' +
                        '</div>' +
                        '<div class="build-parts-body">' +
                            '<div class="parts-editor-head"><span>Part Used</span><span>Serial / SKU</span><span style="text-align:center;">Qty</span><span style="text-align:right;">Unit Cost $</span><span style="text-align:right;">Line Total $</span><span></span></div>' +
                            '<div class="parts-editor-wrap customer-build-parts-list"></div>' +
                            '<div class="parts-fees-grid">' +
                                '<div class="parts-fee-field"><label>Diagnostic Fee (TT$)</label><input type="text" inputmode="decimal" data-charge-input="diagnosticFee" placeholder="0.00" /></div>' +
                                '<div class="parts-fee-field"><label>Service Charge (TT$)</label><input type="text" inputmode="decimal" data-charge-input="serviceCharge" placeholder="0.00" /></div>' +
                            '</div>' +
                            '<div class="parts-totals-bar customer-parts-totals"><span>0 items</span><span>Total: <strong>TT$ 0.00</strong></span></div>' +
                            '<div class="parts-note-field"><label>Change Note (Optional)</label><textarea rows="2" maxlength="500" data-charge-input="chargeNote" placeholder="Reason for the entry or correction"></textarea></div>' +
                        '</div>' +
                    '</div>' +
                    buildStockPanelHTML() +
                    '<div class="note">Top Half: Tech Copy · Bottom Half: Customer Copy (1 sheet).</div>' +
                    '<div class="autoscale-launcher-card">' +
                        '<div class="autoscale-launcher-info">' +
                            '<span class="autoscale-launcher-title">Autoscale &amp; Chat Photos</span>' +
                            '<span class="autoscale-launcher-sub autoscale-summary">Autoscale ON (1224px) · 0 photos</span>' +
                        '</div>' +
                        '<button type="button" data-act="open-autoscale" class="primary">Autoscale &amp; Photos ↗</button>' +
                    '</div>' +
                    '<div class="panel-card sig-bridge-row">' +
                        '<div class="panel-head">' +
                            '<span class="panel-title">Phone Signatures &amp; Slots</span>' +
                            '<span class="panel-meta sig-bridge-status">Connecting :' + DEFAULT_BRIDGE_PORT + '...</span>' +
                        '</div>' +
                        '<div class="sig-slots-grid"></div>' +
                        '<div class="sig-bridge-controls">' +
                            '<input type="text" inputmode="numeric" class="sig-port-input" value="' + DEFAULT_BRIDGE_PORT + '" placeholder="Port" />' +
                            '<button type="button" data-sig-act="connect">Disconnect</button>' +
                            '<button type="button" data-sig-act="sync">Sync</button>' +
                            '<button type="button" data-sig-act="view-sigs">View Signatures</button>' +
                            '<button type="button" data-sig-act="clear" hidden>Clear All</button>' +
                        '</div>' +
                        '<label class="drop-off-signed-check" title="Check this if the customer already signed the physical tech form at drop-off (sends your attached photo only — skips generated form PNG)">' +
                            '<input type="checkbox" data-sig-check="dropped-off" />' +
                            '<div class="drop-off-signed-copy">' +
                                '<span class="drop-off-signed-title">Customer dropped off and signed tech form</span>' +
                                '<span class="drop-off-signed-sub">Sends attached signed photo(s) only (no generated form PNG)</span>' +
                            '</div>' +
                        '</label>' +
                        '<div class="chat-msg-box">' +
                            '<div class="chat-msg-head">' +
                                '<span class="chat-msg-label">Chat Message (editable before sending)</span>' +
                                '<div class="chat-msg-actions">' +
                                    '<span class="panel-meta chat-msg-mode">Auto</span>' +
                                    '<button type="button" data-sig-act="reset-msg" class="chat-msg-reset-btn" hidden>Reset</button>' +
                                '</div>' +
                            '</div>' +
                            '<textarea class="chat-msg-textarea" data-sig-input="chat-message" rows="3" placeholder="Message to post in ticket chat..."></textarea>' +
                        '</div>' +
                        '<div class="send-bar">' +
                            '<button type="button" data-sig-act="chat" class="primary" disabled>Send Form + Sigs to Chat</button>' +
                            '<button type="button" data-sig-act="cancel-send" class="danger" hidden>Cancel</button>' +
                        '</div>' +
                    '</div>' +
                    '<details class="diag-details">' +
                        '<summary><span>DOM Sync Engine</span><span class="sync-perf-readout">Optimized</span></summary>' +
                        '<div class="diag-body">' +
                            '<span>Polling Mode</span>' +
                            '<div class="sync-mode-btns">' +
                                '<button type="button" class="sync-mode-btn" data-sync-mode="optimized">Optimized</button>' +
                                '<button type="button" class="sync-mode-btn" data-sync-mode="legacy">Legacy 250ms</button>' +
                            '</div>' +
                        '</div>' +
                    '</details>' +
                    '<div class="print-disclaimer-hint"></div>' +
                '</div>' +
                '<label class="no-cust-toggle-bar" data-menu-el="no-cust-bar" title="Disable bottom Customer Copy from print, preview &amp; PNG and expand the top form to fill the full page">' +
                    '<span class="no-cust-toggle-left">' +
                        '<input type="checkbox" data-menu-check="no-cust" />' +
                        '<span class="no-cust-toggle-title">Disable Customer Copy</span>' +
                    '</span>' +
                    '<span class="no-cust-toggle-sub" data-menu-el="no-cust-sub">2-Half Sheet</span>' +
                '</label>' +
                '<div class="foot">' +
                    '<button type="button" data-act="preview">Preview</button>' +
                    '<button type="button" data-act="save-png">Save PNG</button>' +
                    '<button type="button" data-act="email">Email Form</button>' +
                    '<button type="button" data-act="print" class="primary">Print Ticket</button>' +
                '</div>' +
            '</div>' +
            '<div class="modal-overlay print-guard" hidden>' +
                '<div class="modal-card" role="dialog" aria-modal="true">' +
                    '<div class="modal-head"><span class="modal-title">Complicated Repair Print Check</span></div>' +
                    '<div class="modal-sub print-guard-sub"></div>' +
                    '<div class="modal-body print-guard-list"></div>' +
                    '<div class="modal-foot"><button type="button" data-guard-act="cancel">Cancel</button><button type="button" data-guard-act="confirm" class="primary"></button></div>' +
                '</div>' +
            '</div>' +
            buildStockGuardHTML() +
            '<div class="modal-overlay sig-viewer-modal" hidden>' +
                '<div class="modal-card" role="dialog" aria-modal="true">' +
                    '<div class="modal-head"><span class="modal-title">Captured Signatures</span><button type="button" data-sig-view="close">Close</button></div>' +
                    '<div class="modal-body sig-view-grid"></div>' +
                    '<div class="modal-foot"><button type="button" data-sig-view="retry-all">Clear &amp; Retry All</button><button type="button" data-sig-view="close" class="primary">Done</button></div>' +
                '</div>' +
            '</div>' +
            '<div class="modal-overlay email-form-modal" hidden>' +
                '<div class="modal-card" role="dialog" aria-modal="true">' +
                    '<div class="modal-head"><span class="modal-title">Email Form via WizzMail</span><button type="button" data-email-act="close">Close</button></div>' +
                    '<div class="modal-body">' +
                        '<div class="email-hint" data-email-signer-banner style="margin-top:0;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;"><span data-email-signer-text>Pulling WizzMail from Signer...</span><button type="button" data-email-act="open-signer" style="padding:3px 8px;font-size:11px;min-height:24px;">Open Signer Vault</button></div>' +
                        '<div class="email-form-grid">' +
                            '<div class="email-field"><label>Customer Email (To)</label><input type="email" data-email-input="to" placeholder="customer@example.com" /></div>' +
                            '<div class="email-field"><label>Your WizzMail (From · pulled from Signer)</label><input type="email" data-email-input="from" placeholder="you@wizztt.com" autocomplete="off" /></div>' +
                            '<div class="email-field"><label>Send Via</label><select data-email-input="client"><option value="wizzmail-smtp">WizzMail Direct Send (Bridge :8787)</option><option value="wizzmail-web">WizzMail Webmail (Copy PNG + Open)</option><option value="eml">Download Ready Draft (.eml w/ PNG)</option><option value="mailto">Default Mail App (mailto:)</option></select></div>' +
                            '<div class="email-field"><label>Form Attachment</label><select data-email-input="copyType"><option value="customer">Customer Copy (PNG)</option><option value="full">Full Form + Signatures (PNG)</option></select></div>' +
                            '<div class="email-field" data-email-smtp-row><label>WizzMail SMTP Host</label><input type="text" data-email-input="smtpHost" placeholder="mail.wizztt.com" autocomplete="off" /></div>' +
                            '<div class="email-field" data-email-smtp-row><label>Port / Password (on Signer)</label><div style="display:flex;gap:6px;"><select data-email-input="smtpPort" style="width:94px;flex-shrink:0;"><option value="465">465 SSL</option><option value="587">587 TLS</option></select><input type="password" data-email-input="smtpPass" placeholder="Saved on signer (leave blank)" autocomplete="new-password" /></div></div>' +
                            '<div class="email-field full" data-email-web-row hidden><label>WizzMail Webmail URL</label><input type="url" data-email-input="webmailUrl" placeholder="https://mail.wizztt.com:2096/" autocomplete="off" /></div>' +
                            '<div class="email-field full"><label>Subject</label><input type="text" data-email-input="subject" /></div>' +
                            '<div class="email-field full"><label>Message</label><textarea data-email-input="body"></textarea></div>' +
                        '</div>' +
                        '<div class="email-hint" data-email-include-summary style="margin-top:8px;margin-bottom:0;"></div>' +
                        '<div class="email-hint" data-email-hint></div>' +
                    '</div>' +
                    '<div class="modal-foot"><button type="button" data-email-act="save-signer" title="Save WizzMail credentials to your local signer PC only (not browser)">Save to Signer</button><button type="button" data-email-act="download-png">Download PNG</button><button type="button" data-email-act="close">Cancel</button><button type="button" data-email-act="send" class="primary">Send via WizzMail</button></div>' +
                '</div>' +
            '</div>' +
            '<div class="modal-overlay history-modal" hidden>' +
                '<div class="modal-card" role="dialog" aria-modal="true">' +
                    '<div class="modal-head"><span class="modal-title">Recent JSON Records &amp; Import</span><button type="button" data-hist-act="close">Close</button></div>' +
                    '<div class="modal-body">' +
                        '<div class="history-profile-bar">' +
                            '<label><span>My Name (Sync)</span><input type="text" data-hist-el="my-name" placeholder="Auto-synced or enter name..." /></label>' +
                            '<label><span>Auto-Log JSON Scope</span><select data-hist-el="auto-scope"><option value="matched">Tech or My Name (Auto)</option><option value="mine">My Tickets Only</option><option value="all">All Opened / Created</option><option value="off">Off (Manual Only)</option></select></label>' +
                        '</div>' +
                        '<div class="history-toolbar">' +
                            '<input type="search" data-hist-el="search" placeholder="Filter ID, customer, device, branch, or part..." />' +
                            '<button type="button" data-hist-act="import">Import JSON</button>' +
                            '<button type="button" data-hist-act="report" class="primary">Chart.js Report &#8599;</button>' +
                        '</div>' +
                        '<input type="file" data-hist-el="file" accept=".json,application/json" hidden />' +
                        '<div class="history-list" data-hist-el="list"></div>' +
                    '</div>' +
                    '<div class="modal-foot"><button type="button" data-hist-act="close" class="primary">Done</button></div>' +
                '</div>' +
            '</div>';

        themedBoxes.add(box);
        applyThemeToBox(box);

        const miniBar = box.querySelector('.mini-bar');
        const miniTitleEl = box.querySelector('.mini-title');
        const badgeEl = box.querySelector('.ticket-id-badge');
        const dragGrip = box.querySelector('.drag-grip');
        const miniOwnerPill = box.querySelector('.mini-owner-pill');
        const summaryCustomerEl = box.querySelector('.summary-customer');
        const summarySubEl = box.querySelector('.summary-sub');
        const summaryModeTag = box.querySelector('.summary-mode-tag');
        const summaryPartsTag = box.querySelector('.summary-parts-tag');
        const summarySigTag = box.querySelector('.summary-sig-tag');
        const menuTabsBarEl = box.querySelector('.menu-tabs-bar');
        const menuTabBtns = box.querySelectorAll('[data-menu-tab]');
        const tabPartsBadgeEl = box.querySelector('.tab-parts-badge');
        const tabSignBadgeEl = box.querySelector('.tab-sign-badge');
        const toolsDropdownBtn = box.querySelector('[data-menu-act="toggle-tools"]');
        const toolsDropdownMenu = box.querySelector('.tools-dropdown-menu');
        const toolsPhotosMetaEl = box.querySelector('.tools-photos-meta');
        const toolsCopyIdMetaEl = box.querySelector('[data-tool-act="copy-id"] .tools-menu-meta');
        const toolsAutologMetaEl = box.querySelector('.tools-autolog-meta');
        const toolsNoCustMetaEl = box.querySelector('.tools-nocust-meta');
        const toolsSyncMetaEl = box.querySelector('.tools-sync-meta');
        const menuNoCustBarEl = box.querySelector('[data-menu-el="no-cust-bar"]');
        const menuNoCustCheckEl = box.querySelector('[data-menu-check="no-cust"]');
        const menuNoCustSubEl = box.querySelector('[data-menu-el="no-cust-sub"]');
        const fieldsEl = box.querySelector('.fields');
        const scrollBodyEl = box.querySelector('.scroll-body');
        const noteEl = box.querySelector('.note');
        const toggleBtn = box.querySelector('[data-act="toggle-pop"]');
        const resetBtn = box.querySelector('[data-act="reset-crm"]');
        const openAutoscaleBtn = box.querySelector('[data-act="open-autoscale"]');
        const catBtns = box.querySelectorAll('[data-cat-btn]');
        const buildSourceBarEl = box.querySelector('.build-source-bar');
        const buildSourceBtns = box.querySelectorAll('[data-build-src]');
        const buildPartsCardEl = box.querySelector('.build-parts-card');
        const buildPartsTitleEl = box.querySelector('.customer-parts-card-title');
        const buildPartsBodyEl = box.querySelector('.build-parts-body');
        const partsSyncPillEl = box.querySelector('.parts-sync-pill');
        const jumpCrmPartsBtn = box.querySelector('[data-parts-act="jump-crm"]');
        const toggleCustomerPartsBtn = box.querySelector('[data-parts-act="toggle"]');
        const customerBuildPartsListEl = box.querySelector('.customer-build-parts-list');
        const customerPartsTotalsEl = box.querySelector('.customer-parts-totals');
        const addCustomerPartBtn = box.querySelector('[data-parts-act="add"]');
        const chargeDiagInputEl = box.querySelector('[data-charge-input="diagnosticFee"]');
        const chargeSvcInputEl = box.querySelector('[data-charge-input="serviceCharge"]');
        const chargeNoteInputEl = box.querySelector('[data-charge-input="chargeNote"]');
        const stockPanelEl = box.querySelector('.stock-build-panel');
        const autoscaleCardEl = box.querySelector('.autoscale-launcher-card');
        const sigBridgeRowEl = box.querySelector('.sig-bridge-row');
        const diagDetailsEl = box.querySelector('.diag-details');
        const footPreviewBtn = box.querySelector('[data-act="preview"]');
        const footSavePngBtn = box.querySelector('[data-act="save-png"]');
        const footEmailBtn = box.querySelector('[data-act="email"]');
        const footPrintBtn = box.querySelector('[data-act="print"]');
        const ownershipWarnEl = box.querySelector('.ownership-warn');
        const hintEl = box.querySelector('.print-disclaimer-hint');

        let activeMenuTab = 'details';
        const fieldInputMap = new Map();

        function closeToolsDropdown() {
            if (toolsDropdownMenu) toolsDropdownMenu.hidden = true;
            if (toolsDropdownBtn) {
                toolsDropdownBtn.classList.remove('open');
                toolsDropdownBtn.setAttribute('aria-expanded', 'false');
            }
        }

        function setActiveMenuTab(tabName) {
            const nextTab = (tabName === 'parts' || tabName === 'sign') ? tabName : 'details';
            activeMenuTab = nextTab;
            menuTabBtns.forEach((btn) => {
                const isActive = btn.getAttribute('data-menu-tab') === nextTab;
                btn.classList.toggle('active', isActive);
                btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
            });
            refreshSectionVisibility();
            if (scrollBodyEl) scrollBodyEl.scrollTop = 0;
        }

        function refreshSectionVisibility() {
            const stockActive = isStockMode();
            if (menuTabsBarEl) menuTabsBarEl.hidden = stockActive;
            if (stockPanelEl) stockPanelEl.hidden = !stockActive;
            if (stockActive) {
                if (fieldsEl) fieldsEl.hidden = true;
                if (buildPartsCardEl) buildPartsCardEl.hidden = true;
                if (noteEl) noteEl.hidden = true;
                if (menuNoCustBarEl) menuNoCustBarEl.hidden = true;
                if (autoscaleCardEl) autoscaleCardEl.hidden = true;
                if (sigBridgeRowEl) sigBridgeRowEl.hidden = true;
                if (diagDetailsEl) diagDetailsEl.hidden = true;
                if (hintEl) hintEl.hidden = true;
                return;
            }
            const showDetails = activeMenuTab === 'details';
            const showParts = activeMenuTab === 'parts';
            const showSign = activeMenuTab === 'sign';

            if (menuNoCustBarEl) menuNoCustBarEl.hidden = false;
            if (fieldsEl) fieldsEl.hidden = !showDetails;
            if (hintEl) hintEl.hidden = !showDetails;
            if (noteEl) noteEl.hidden = !showDetails;
            if (buildPartsCardEl) buildPartsCardEl.hidden = !showParts;
            if (sigBridgeRowEl) sigBridgeRowEl.hidden = !showSign;
            if (autoscaleCardEl) autoscaleCardEl.hidden = !showSign;
            if (diagDetailsEl) diagDetailsEl.hidden = !showSign;
            if (showParts) {
                if (buildPartsBodyEl) buildPartsBodyEl.hidden = false;
                if (toggleCustomerPartsBtn) toggleCustomerPartsBtn.hidden = true;
                if (addCustomerPartBtn) addCustomerPartBtn.hidden = false;
            }
            refreshNoCustUi();
        }

        // --- 9B. Popout Shell, Drag & Stock Mode Controller
        function applyWrapperPos(pos) {
            const clamped = clampMenuPos(pos, box);
            menuPos = clamped;
            wrapper.style.setProperty('left', Math.round(clamped.left) + 'px', 'important');
            wrapper.style.setProperty('top', Math.round(clamped.top) + 'px', 'important');
            wrapper.style.setProperty('right', 'auto', 'important');
        }

        function setExpanded(expanded) {
            box.classList.toggle('collapsed', !expanded);
            toggleBtn.textContent = expanded ? 'Hide ▴' : 'Pop Out ▾';
            if (!expanded) closeToolsDropdown();
            requestAnimationFrame(() => applyWrapperPos(menuPos));
        }
        setExpanded(startExpanded);

        let suppressClickUntil = 0;
        let dragState = null;

        miniBar.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            if (e.target && e.target.closest && e.target.closest('.mini-actions, button')) return;
            dragState = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origLeft: menuPos.left, origTop: menuPos.top, moved: false };
            miniBar.classList.add('dragging');
            try { miniBar.setPointerCapture(e.pointerId); } catch (_) {}
        });

        miniBar.addEventListener('pointermove', (e) => {
            if (!dragState || e.pointerId !== dragState.pointerId) return;
            const dx = e.clientX - dragState.startX;
            const dy = e.clientY - dragState.startY;
            if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
            dragState.moved = true;
            applyWrapperPos({ left: dragState.origLeft + dx, top: dragState.origTop + dy });
        });

        const finishDrag = (e) => {
            if (!dragState || (e && e.pointerId !== undefined && e.pointerId !== dragState.pointerId)) return;
            const wasMoved = dragState.moved;
            try { miniBar.releasePointerCapture(dragState.pointerId); } catch (_) {}
            dragState = null;
            miniBar.classList.remove('dragging');
            if (wasMoved) { suppressClickUntil = performance.now() + 150; saveMenuPos(menuPos); }
        };
        miniBar.addEventListener('pointerup', finishDrag);
        miniBar.addEventListener('pointercancel', finishDrag);

        dragGrip.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            applyWrapperPos(DEFAULT_MENU_POS);
            saveMenuPos(menuPos);
        });

        box.querySelector('.mini-info').addEventListener('click', () => {
            if (performance.now() < suppressClickUntil) return;
            setExpanded(box.classList.contains('collapsed'));
        });
        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setExpanded(box.classList.contains('collapsed'));
        });

        box.addEventListener('click', (e) => {
            fieldsEl.querySelectorAll('.disclaimer-dropdown-menu').forEach((m) => { m.hidden = true; });
            fieldsEl.querySelectorAll('.disclaimer-dropdown-btn').forEach((b) => { b.classList.remove('open'); });
            if (!(e.target && e.target.closest && e.target.closest('.tools-dropdown-wrap'))) {
                closeToolsDropdown();
            }
        });

        menuTabBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                setActiveMenuTab(btn.getAttribute('data-menu-tab'));
            });
        });
        if (summaryModeTag) {
            summaryModeTag.addEventListener('click', () => {
                if (!isStockMode()) setActiveMenuTab('details');
            });
        }
        if (summaryPartsTag) {
            summaryPartsTag.addEventListener('click', () => {
                if (!isStockMode()) setActiveMenuTab('parts');
            });
        }
        if (summarySigTag) {
            summarySigTag.addEventListener('click', () => {
                if (!isStockMode()) setActiveMenuTab('sign');
            });
        }
        if (toolsDropdownBtn && toolsDropdownMenu) {
            toolsDropdownBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const willOpen = toolsDropdownMenu.hidden;
                toolsDropdownMenu.hidden = !willOpen;
                toolsDropdownBtn.classList.toggle('open', willOpen);
                toolsDropdownBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            });
            toolsDropdownMenu.addEventListener('click', (e) => {
                const item = e.target && e.target.closest && e.target.closest('[data-tool-act]');
                if (!item) return;
                e.stopPropagation();
                const act = item.getAttribute('data-tool-act');
                closeToolsDropdown();
                if (act === 'jump-crm') {
                    openCrmPartsAndCharges();
                } else if (act === 'autoscale') {
                    openAutoscalePopup();
                } else if (act === 'save-png') {
                    if (footSavePngBtn) footSavePngBtn.click();
                } else if (act === 'log-json') {
                    if (isStockMode()) {
                        const draftOne = stockCtrl.getCurrentDraftData();
                        logRecordsToBridge([draftOne], 'manual-log').then((res) => {
                            showNotice(
                                res.synced ? 'Logged to JSON Report' : 'Saved Locally',
                                res.synced
                                    ? 'Saved Stock entry ' + draftOne.ticketId + ' to wizz-records.json.'
                                    : 'Saved locally (start node sign.mjs to sync wizz-records.json).'
                            );
                        });
                    } else {
                        const d = currentData();
                        flushTicketDraft();
                        logRecordsToBridge(d, 'manual-log').then((res) => {
                            showNotice(
                                res.synced ? 'Logged to JSON Report' : 'Saved Locally',
                                res.synced
                                    ? 'Saved ticket ' + sessionTicketId + ' to wizz-records.json.'
                                    : 'Saved locally (start node sign.mjs to sync wizz-records.json).'
                            );
                        });
                    }
                } else if (act === 'cycle-autolog') {
                    const order = ['matched', 'mine', 'all', 'off'];
                    const cur = getAutoLogScope();
                    const nextScope = order[(order.indexOf(cur) + 1) % order.length];
                    setAutoLogScope(nextScope);
                    if (toolsAutologMetaEl) toolsAutologMetaEl.textContent = AUTO_LOG_SCOPE_LABELS[nextScope] || 'Tech / Me';
                    if (historyAutoScopeEl) historyAutoScopeEl.value = nextScope;
                    if (nextScope !== 'off') triggerAutoJsonRecord(hasRealSessionId ? 'opened' : 'created');
                    const descMap = {
                        matched: 'Auto-storing tickets matched to any Technician or My Name.',
                        mine: 'Auto-storing only tickets matched to My Name (' + (getMyProfileName() || 'not set') + ').',
                        all: 'Auto-storing every ticket opened or created.',
                        off: 'Automatic JSON logging paused (manual Log/Print still saves).',
                    };
                    showNotice('Auto-Log JSON Scope', descMap[nextScope] || 'Updated.');
                } else if (act === 'export-json') {
                    if (isStockMode()) {
                        stockCtrl.handleExport();
                    } else {
                        const d = currentData();
                        flushTicketDraft();
                        if (exportTicketJson(d)) {
                            logRecordsToBridge(d, 'export-json');
                            showNotice('Exported JSON', 'Ticket ' + sessionTicketId + ' downloaded as JSON and logged.');
                        }
                    }
                } else if (act === 'history') {
                    openHistoryModal();
                } else if (act === 'open-report') {
                    openBridgeReportPage();
                } else if (act === 'copy-id') {
                    const idText = isStockMode() && stockCtrl ? stockCtrl.getSummaryInfo().ticketId : sessionTicketId;
                    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                        navigator.clipboard.writeText(idText).then(
                            () => showNotice('Ticket ID Copied', idText + ' copied to clipboard.'),
                            () => showNotice('Ticket ID', idText)
                        );
                    } else {
                        showNotice('Ticket ID', idText);
                    }
                } else if (act === 'toggle-nocust') {
                    const nextNoCust = setDisableCustomerCopyPref(!getDisableCustomerCopyPref());
                    refreshNoCustUi();
                    if (transferPopoutSession && typeof transferPopoutSession.refreshNoCustToggle === 'function') {
                        try { transferPopoutSession.refreshNoCustToggle(); } catch (_) {}
                    }
                    showNotice(
                        nextNoCust ? 'Customer Copy Disabled' : 'Customer Copy Enabled',
                        nextNoCust ? 'Printing / exporting single full-page top form only.' : 'Printing / exporting full 2-half sheet (Tech + Customer Copy).'
                    );
                } else if (act === 'toggle-sync') {
                    const nextMode = syncEngineMode === 'optimized' ? 'legacy' : 'optimized';
                    applySyncEngineMode(nextMode);
                    showNotice('DOM Sync Engine', 'Switched to ' + (nextMode === 'optimized' ? 'Optimized' : 'Legacy 250ms') + ' mode.');
                } else if (act === 'changelog') {
                    showUpdateChangelog({ manual: true });
                } else if (act === 'reset-crm') {
                    resetEditsToCrm();
                }
            });
        }

        function refreshNoCustUi() {
            const noCust = getDisableCustomerCopyPref();
            if (menuNoCustCheckEl) menuNoCustCheckEl.checked = noCust;
            if (menuNoCustBarEl) menuNoCustBarEl.classList.toggle('is-disabled', noCust);
            if (menuNoCustSubEl) menuNoCustSubEl.textContent = noCust ? 'Single Full-Page Form Only' : '2-Half Sheet';
            if (toolsNoCustMetaEl) toolsNoCustMetaEl.textContent = noCust ? 'Disabled' : 'On (2-Half)';
            if (typeof fieldsEl !== 'undefined' && fieldsEl && typeof fieldsEl._updateTransferStatus === 'function') {
                fieldsEl._updateTransferStatus();
            }
        }
        if (menuNoCustCheckEl) {
            menuNoCustCheckEl.addEventListener('change', () => {
                setDisableCustomerCopyPref(menuNoCustCheckEl.checked);
                refreshNoCustUi();
                if (transferPopoutSession && typeof transferPopoutSession.refreshNoCustToggle === 'function') {
                    try { transferPopoutSession.refreshNoCustToggle(); } catch (_) {}
                }
            });
        }

        const historyModalEl = box.querySelector('.history-modal');
        const historyMyNameEl = box.querySelector('[data-hist-el="my-name"]');
        const historyAutoScopeEl = box.querySelector('[data-hist-el="auto-scope"]');
        const historySearchEl = box.querySelector('[data-hist-el="search"]');
        const historyListEl = box.querySelector('[data-hist-el="list"]');
        const historyFileEl = box.querySelector('[data-hist-el="file"]');
        let mergedHistoryRecords = loadLocalRecords();

        if (historyMyNameEl) {
            ['keydown', 'keyup', 'keypress'].forEach((t) => historyMyNameEl.addEventListener(t, (e) => e.stopPropagation()));
            historyMyNameEl.addEventListener('change', () => {
                const updated = setMyProfileName(historyMyNameEl.value, true);
                historyMyNameEl.value = updated;
                lastAutoLogDigest = '';
                triggerAutoJsonRecord(hasRealSessionId ? 'opened' : 'created');
            });
        }
        if (historyAutoScopeEl) {
            historyAutoScopeEl.addEventListener('change', () => {
                const nextScope = setAutoLogScope(historyAutoScopeEl.value);
                if (toolsAutologMetaEl) toolsAutologMetaEl.textContent = AUTO_LOG_SCOPE_LABELS[nextScope] || 'Tech / Me';
                if (nextScope !== 'off') {
                    lastAutoLogDigest = '';
                    triggerAutoJsonRecord(hasRealSessionId ? 'opened' : 'created');
                }
            });
        }

        function restoreRecordIntoForm(rec) {
            if (!rec || typeof rec !== 'object') return;
            const modeVal = String(rec.mode || rec.buildSource || '').toLowerCase();
            if (modeVal === 'stock') {
                ticketCategory = 'build';
                buildSource = 'stock';
                saveStockDraft(createEmptyStockDraft(Object.assign({}, rec, {
                    buildParts: rec.buildParts || rec.parts,
                    ticketId: rec.ticketId || generateStockBuildId(),
                })));
                if (stockCtrl) stockCtrl.refreshFromStorage();
                refreshCategoryUi();
                if (historyModalEl) historyModalEl.hidden = true;
                showNotice('Restored Stock Entry', 'Loaded ' + (rec.device || rec.ticketId || 'Stock Draft') + ' into From Stock.');
                return;
            }
            ticketCategory = modeVal === 'build' ? 'build' : 'customer';
            buildSource = 'customer';
            const restoreKeys = ['customer', 'phone', 'email', 'branch', 'toBranch', 'techAssigned', 'sentToTechnician', 'category', 'device', 'serial', 'subject', 'description', 'workDone', 'chargeNote', 'diagnosticFee', 'serviceCharge', 'price', 'diagnosticFeePaid', 'itemChecked', 'transferToServiceCenter'];
            restoreKeys.forEach((k) => {
                if (rec[k] !== undefined && rec[k] !== null) {
                    const isTri = (k === 'diagnosticFeePaid' || k === 'itemChecked' || k === 'transferToServiceCenter');
                    const valStr = isTri ? normalizeTriCheckState(rec[k]) : String(rec[k]);
                    if (isTri && !valStr) return;
                    unifiedValues[k] = k === 'price' && rec.priceLabel && !rec.price ? String(rec.priceLabel) : valStr;
                    userEditedKeys.add(k);
                    applyFieldToDom(k, unifiedValues[k]);
                }
            });
            if (Array.isArray(rec.disclaimers)) {
                unifiedValues.disclaimers = rec.disclaimers.slice();
                userEditedKeys.add('disclaimers');
                syncDropdownCheckboxesFromValues(false);
            }
            if (Array.isArray(rec.equipmentItems) && rec.equipmentItems.length > 0) {
                unifiedValues.equipmentItems = sanitizeEquipmentItems(rec.equipmentItems);
                userEditedKeys.add('equipmentItems');
                if (fieldsEl && typeof fieldsEl._refreshEquipmentEditor === 'function') fieldsEl._refreshEquipmentEditor();
            }
            const partsArr = Array.isArray(rec.buildParts) ? rec.buildParts : Array.isArray(rec.parts) ? rec.parts : [];
            if (partsArr.length > 0) {
                unifiedValues.buildParts = sanitizeBuildParts(partsArr);
                userEditedKeys.add('buildParts');
                renderCustomerBuildPartsEditor();
            }
            syncChargeFeeInputsToDom();
            if (fieldsEl && typeof fieldsEl._refreshTriChecks === 'function') fieldsEl._refreshTriChecks();
            flushTicketDraft();
            refreshCategoryUi();
            refreshSummaryStrip();
            if (historyModalEl) historyModalEl.hidden = true;
            showNotice('Record Restored', 'Loaded ' + (rec.ticketId || rec.customer || 'entry') + ' into active form.');
        }

        function renderHistoryList() {
            if (!historyListEl) return;
            const q = String(historySearchEl ? historySearchEl.value : '').trim().toLowerCase();
            const list = mergedHistoryRecords.filter((rec) => {
                if (!q) return true;
                const hay = [
                    rec.ticketId, rec.customer, rec.device, rec.branch, rec.techAssigned, rec.mode,
                    ...(Array.isArray(rec.parts) ? rec.parts.map((p) => (p.part || '') + ' ' + (p.serial || '')) : []),
                ].join(' ').toLowerCase();
                return hay.includes(q);
            });
            historyListEl.innerHTML = '';
            if (list.length === 0) {
                historyListEl.innerHTML = '<div class="stock-empty-msg">No saved records found yet. Print, Save PNG, Email, or Export JSON to start logging entries.</div>';
                return;
            }
            list.slice(0, 40).forEach((rec) => {
                const row = document.createElement('div');
                row.className = 'history-row';
                const modeLabel = rec.mode === 'stock' ? 'Stock' : rec.mode === 'build' ? 'Build' : 'Customer';
                const when = rec.updatedAt || rec.createdAt ? new Date(rec.updatedAt || rec.createdAt).toLocaleString() : '';
                const totalTxt = rec.priceLabel || (Number(rec.ticketTotal) > 0 ? ('TT$ ' + Number(rec.ticketTotal).toFixed(2)) : (rec.price || ''));
                row.innerHTML =
                    '<div class="history-row-info">' +
                        '<div class="history-row-title">' + escapeHtml((rec.ticketId || 'Ticket') + ' · ' + (rec.customer || rec.device || 'Walk-in')) + '</div>' +
                        '<div class="history-row-sub">' + escapeHtml([modeLabel, rec.branch, rec.device, rec.techAssigned, when].filter(Boolean).join(' · ')) + '</div>' +
                    '</div>' +
                    (totalTxt ? '<span class="history-row-meta">' + escapeHtml(totalTxt) + '</span>' : '') +
                    '<button type="button" data-hist-restore>Restore</button>';
                row.querySelector('[data-hist-restore]').addEventListener('click', () => restoreRecordIntoForm(rec));
                historyListEl.appendChild(row);
            });
        }

        function openHistoryModal() {
            if (!historyModalEl) return;
            syncMyProfileNameFromDom();
            if (historyMyNameEl) historyMyNameEl.value = getMyProfileName();
            if (historyAutoScopeEl) historyAutoScopeEl.value = getAutoLogScope();
            mergedHistoryRecords = loadLocalRecords();
            renderHistoryList();
            historyModalEl.hidden = false;
            bridgeApiCall('GET', '/api/profile', null, 2500)
                .then((prof) => {
                    if (prof && prof.myName && !getMyProfileName()) {
                        const synced = setMyProfileName(prof.myName, false);
                        if (historyMyNameEl && shadow.activeElement !== historyMyNameEl) historyMyNameEl.value = synced;
                    }
                })
                .catch(() => {});
            bridgeApiCall('GET', '/api/records?limit=50', null, 3500)
                .then((resp) => {
                    if (resp && Array.isArray(resp.records)) {
                        const map = new Map();
                        resp.records.forEach((r) => { if (r) map.set(String(r.recordKey || r.id || r.ticketId), r); });
                        loadLocalRecords().forEach((r) => {
                            const k = String(r.recordKey || r.ticketId);
                            if (r && !map.has(k)) map.set(k, r);
                        });
                        mergedHistoryRecords = Array.from(map.values()).sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0));
                        saveLocalRecords(mergedHistoryRecords);
                        renderHistoryList();
                    }
                })
                .catch(() => {});
        }

        if (historySearchEl) {
            ['keydown', 'keyup', 'keypress'].forEach((t) => historySearchEl.addEventListener(t, (e) => e.stopPropagation()));
            historySearchEl.addEventListener('input', renderHistoryList);
        }
        box.querySelectorAll('[data-hist-act="close"]').forEach((btn) => {
            btn.addEventListener('click', () => { if (historyModalEl) historyModalEl.hidden = true; });
        });
        const histReportBtn = box.querySelector('[data-hist-act="report"]');
        if (histReportBtn) histReportBtn.addEventListener('click', () => openBridgeReportPage());
        const histImportBtn = box.querySelector('[data-hist-act="import"]');
        if (histImportBtn && historyFileEl) {
            histImportBtn.addEventListener('click', () => { historyFileEl.value = ''; historyFileEl.click(); });
            historyFileEl.addEventListener('change', () => {
                const file = historyFileEl.files && historyFileEl.files[0];
                if (!file) return;
                const fr = new FileReader();
                fr.onload = () => {
                    try {
                        const parsed = JSON.parse(String(fr.result || '{}'));
                        const arr = Array.isArray(parsed)
                            ? parsed
                            : Array.isArray(parsed.tickets)
                            ? parsed.tickets
                            : Array.isArray(parsed.records)
                            ? parsed.records
                            : [parsed];
                        const valid = arr.filter((x) => x && typeof x === 'object');
                        if (!valid.length) throw new Error('No ticket records found in JSON.');
                        if (valid.length === 1) {
                            restoreRecordIntoForm(valid[0]);
                            return;
                        }
                        mergedHistoryRecords = upsertLocalRecords(valid.map((x) => buildRecordPayloadFromData(x, 'imported')));
                        renderHistoryList();
                        showNotice('JSON Loaded', 'Added ' + valid.length + ' records into History. Click Restore on any row.');
                    } catch (err) {
                        showNotice('Import Failed', String(err && err.message ? err.message : err));
                    }
                };
                fr.readAsText(file);
            });
        }

        function rebuildFieldInputMap() {
            fieldInputMap.clear();
            fieldsEl.querySelectorAll('[data-key]').forEach((el) => {
                const k = el.getAttribute('data-key');
                if (k) fieldInputMap.set(k, el);
            });
        }

        function applyFieldToDom(fieldKey, newVal) {
            const input = fieldInputMap.get(fieldKey) || fieldsEl.querySelector('[data-key="' + fieldKey + '"]');
            if (!input || shadow.activeElement === input) return;
            setElementValueSafely(input, newVal);
        }

        function isStockMode() {
            return ticketCategory === 'build' && buildSource === 'stock';
        }

        let stockCtrl = null;
        function updateStockFooterLabels() {
            if (!isStockMode() || !stockCtrl) {
                if (footPreviewBtn) footPreviewBtn.textContent = 'Preview';
                if (footSavePngBtn) footSavePngBtn.textContent = 'Save PNG';
                if (footEmailBtn) footEmailBtn.textContent = 'Email Form';
                if (footPrintBtn) footPrintBtn.textContent = 'Print Ticket';
                return;
            }
            const info = stockCtrl.getSummaryInfo();
            if (footPreviewBtn) footPreviewBtn.textContent = info.qCount > 0 ? 'Preview (' + info.qCount + ')' : 'Preview';
            if (footSavePngBtn) footSavePngBtn.textContent = 'Save PNG';
            if (footEmailBtn) footEmailBtn.textContent = 'JSON';
            if (footPrintBtn) footPrintBtn.textContent = info.qCount > 0 ? 'Print (' + info.qCount + ' · ' + info.pagesCount + 'p)' : 'Print Ticket';
        }

        stockCtrl = createStockController({
            box,
            shadow,
            initialBranch: unifiedValues.branch || defaultAssignedStore,
            initialTech: unifiedValues.techAssigned || 'Unassigned',
            onChanged: () => {
                if (isStockMode()) {
                    const info = stockCtrl.getSummaryInfo();
                    if (badgeEl) badgeEl.textContent = info.ticketId;
                }
                updateStockFooterLabels();
                refreshSummaryStrip();
            },
        });

        function currentData() {
            if (isStockMode()) {
                return Object.assign({}, stockCtrl.getCurrentDraftData(), {
                    autoscale: autoscaleEnabled,
                    autoscalePreset,
                });
            }
            syncContainerInputsToValues(fieldsEl, unifiedValues);
            unifiedValues.ticketId = sessionTicketId;
            UNIFIED_FIELDS.forEach(({ key, type }) => {
                if (key.startsWith('__')) return;
                if (unifiedValues[key] === undefined) {
                    unifiedValues[key] = type === 'disclaimers' ? [] : type === 'switch' ? false : '';
                }
            });
            const eqItemsClean = Array.isArray(unifiedValues.equipmentItems)
                ? sanitizeEquipmentItems(unifiedValues.equipmentItems)
                : null;
            const eqSum = eqItemsClean ? summarizeEquipmentItems(eqItemsClean) : null;
            const data = Object.assign({}, unifiedValues, {
                ticketId: sessionTicketId,
                ticketCategory,
                buildSource: ticketCategory === 'build' ? buildSource : 'customer',
                device: String(unifiedValues.device || '').trim() || (eqSum ? eqSum.deviceSummary : ''),
                serial: String(unifiedValues.serial || '').trim() || (eqSum ? eqSum.serialSummary : ''),
                equipmentItems: eqItemsClean,
                buildParts: sanitizeBuildParts(unifiedValues.buildParts),
                diagnosticFee: String(unifiedValues.diagnosticFee || ''),
                serviceCharge: String(unifiedValues.serviceCharge || ''),
                diagnosticFeePaid: getEffectiveTriCheckState('diagnosticFeePaid', unifiedValues),
                itemChecked: getEffectiveTriCheckState('itemChecked', unifiedValues),
                transferToServiceCenter: getEffectiveTriCheckState('transferToServiceCenter', unifiedValues),
                chargeNote: String(unifiedValues.chargeNote || ''),
                hasCrmChargeForm: Boolean(unifiedValues.hasCrmChargeForm),
                disableCustomerCopy: getDisableCustomerCopyPref(),
                autoscale: autoscaleEnabled,
                autoscalePreset,
                _ticketType: ticketCategory === 'build'
                    ? (isTransferActive(unifiedValues) ? 'Build & Transfer Ticket' : 'Build Ticket (Tech Copy)')
                    : (isTransferActive(unifiedValues) ? 'Service & Transfer Ticket' : 'Customer Ticket (Tech Copy)'),
            });
            if (Array.isArray(unifiedValues.disclaimers)) data.disclaimers = [...unifiedValues.disclaimers];
            data.customerDroppedOffSigned = Boolean(customerDroppedOffSigned);
            data.signatures = Object.assign({}, capturedSignatures);
            data.signatureMeta = Object.assign({}, capturedSignatureMeta);
            return data;
        }

        // --- 9C. CRM Charge Form Parts & Fees Editor
        let customerPartsManualOpen = null;
        function hasCustomerChargeDetails() {
            const parts = sanitizeBuildParts(unifiedValues.buildParts);
            const hasParts = parts.some((p) => p.part.trim() || p.serial.trim() || p.price.trim());
            const diagNum = parseMoneyNumber(unifiedValues.diagnosticFee);
            const svcNum = parseMoneyNumber(unifiedValues.serviceCharge);
            return hasParts ||
                (Number.isFinite(diagNum) && diagNum > 0) ||
                (Number.isFinite(svcNum) && svcNum > 0) ||
                Boolean(String(unifiedValues.chargeNote || '').trim()) ||
                Boolean(unifiedValues.hasCrmChargeForm);
        }

        let lastCustomerPartsTotalKey = '';
        function updateCustomerPartsTotalsUi() {
            const list = sanitizeBuildParts(unifiedValues.buildParts);
            const totals = computeBuildPartsTotals(list);
            const filledCount = list.filter((p) => p.part.trim() || p.serial.trim() || p.price.trim()).length;
            const diagNum = parseMoneyNumber(unifiedValues.diagnosticFee);
            const svcNum = parseMoneyNumber(unifiedValues.serviceCharge);
            const diagVal = Number.isFinite(diagNum) ? diagNum : 0;
            const svcVal = Number.isFinite(svcNum) ? svcNum : 0;
            const grandVal = totals.extendedSum + diagVal + svcVal;
            const showSynced = Boolean(unifiedValues.hasCrmChargeForm);
            const hasDetails = hasCustomerChargeDetails();
            const shouldOpen = activeMenuTab === 'parts' || ticketCategory === 'build'
                ? true
                : (customerPartsManualOpen !== null ? customerPartsManualOpen : hasDetails);
            const nextKey = [
                filledCount,
                totals.extendedSum.toFixed(2),
                diagVal.toFixed(2),
                svcVal.toFixed(2),
                grandVal.toFixed(2),
                showSynced ? '1' : '0',
                ticketCategory,
                activeMenuTab,
                shouldOpen ? '1' : '0',
                hasDetails ? '1' : '0',
            ].join('|');
            if (nextKey === lastCustomerPartsTotalKey) return;
            lastCustomerPartsTotalKey = nextKey;

            if (customerPartsTotalsEl) {
                customerPartsTotalsEl.innerHTML =
                    '<span>' + filledCount + ' part' + (filledCount === 1 ? '' : 's') + ': TT$ ' + formatMoneyAmount(totals.extendedSum) + ' · Diag: TT$ ' + formatMoneyAmount(diagVal) + ' · Svc: TT$ ' + formatMoneyAmount(svcVal) + '</span>' +
                    '<span>Ticket Total: <strong>TT$ ' + formatMoneyAmount(grandVal) + '</strong></span>';
            }
            if (partsSyncPillEl) {
                partsSyncPillEl.hidden = !showSynced;
                partsSyncPillEl.classList.toggle('synced', showSynced);
                if (showSynced) {
                    partsSyncPillEl.textContent = filledCount > 0 ? filledCount + ' part' + (filledCount > 1 ? 's' : '') + ' · TT$ ' + formatMoneyAmount(grandVal) : 'TT$ ' + formatMoneyAmount(grandVal);
                }
            }
            if (tabPartsBadgeEl) {
                tabPartsBadgeEl.textContent = grandVal > 0 ? ('TT$ ' + formatMoneyAmount(grandVal)) : String(filledCount);
                tabPartsBadgeEl.classList.toggle('ok', grandVal > 0 || filledCount > 0);
            }
            if (buildPartsTitleEl) {
                buildPartsTitleEl.textContent = ticketCategory === 'build'
                    ? 'Parts & Charges (Customer Build)'
                    : (hasDetails ? 'Parts & Charges (Print Section)' : 'Parts & Charges (Optional)');
            }
            if (buildPartsBodyEl) buildPartsBodyEl.hidden = !shouldOpen;
            if (toggleCustomerPartsBtn) {
                toggleCustomerPartsBtn.hidden = activeMenuTab === 'parts' || ticketCategory === 'build';
                toggleCustomerPartsBtn.textContent = shouldOpen ? 'Hide' : 'Edit';
            }
            if (addCustomerPartBtn) addCustomerPartBtn.hidden = !shouldOpen;
        }

        function syncChargeFeeInputsToDom() {
            if (chargeDiagInputEl && shadow.activeElement !== chargeDiagInputEl) {
                setElementValueSafely(chargeDiagInputEl, unifiedValues.diagnosticFee || '');
            }
            if (chargeSvcInputEl && shadow.activeElement !== chargeSvcInputEl) {
                setElementValueSafely(chargeSvcInputEl, unifiedValues.serviceCharge || '');
            }
            if (chargeNoteInputEl && shadow.activeElement !== chargeNoteInputEl) {
                setElementValueSafely(chargeNoteInputEl, unifiedValues.chargeNote || '');
            }
        }

        function syncManualChargePrice() {
            if (userEditedKeys.has('price')) return;
            const list = sanitizeBuildParts(unifiedValues.buildParts);
            const totals = computeBuildPartsTotals(list);
            const diagNum = parseMoneyNumber(unifiedValues.diagnosticFee);
            const svcNum = parseMoneyNumber(unifiedValues.serviceCharge);
            const grandVal = totals.extendedSum + (Number.isFinite(diagNum) ? diagNum : 0) + (Number.isFinite(svcNum) ? svcNum : 0);
            if (grandVal > 0) {
                unifiedValues.price = 'TT$ ' + formatMoneyAmount(grandVal);
                applyFieldToDom('price', unifiedValues.price);
            } else {
                unifiedValues.price = lastCrmSnapshot.price || '';
                applyFieldToDom('price', unifiedValues.price);
            }
        }

        function renderCustomerBuildPartsEditor() {
            if (!Array.isArray(unifiedValues.buildParts) || unifiedValues.buildParts.length === 0) {
                unifiedValues.buildParts = [{ part: '', serial: '', qty: '', price: '', extended: '' }];
            }
            renderPartsRowsEditor(customerBuildPartsListEl, unifiedValues.buildParts, (nextParts) => {
                unifiedValues.buildParts = nextParts;
                userEditedKeys.add('buildParts');
                syncManualChargePrice();
                updateCustomerPartsTotalsUi();
                refreshSummaryStrip();
                persistTicketDraft();
                scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 850);
            });
            syncChargeFeeInputsToDom();
            updateCustomerPartsTotalsUi();
        }

        if (jumpCrmPartsBtn) {
            jumpCrmPartsBtn.addEventListener('click', () => openCrmPartsAndCharges());
        }

        if (toggleCustomerPartsBtn) {
            toggleCustomerPartsBtn.addEventListener('click', () => {
                const currentlyOpen = buildPartsBodyEl ? !buildPartsBodyEl.hidden : false;
                customerPartsManualOpen = !currentlyOpen;
                updateCustomerPartsTotalsUi();
            });
        }

        if (addCustomerPartBtn) {
            addCustomerPartBtn.addEventListener('click', () => {
                customerPartsManualOpen = true;
                unifiedValues.buildParts = sanitizeBuildParts(unifiedValues.buildParts);
                unifiedValues.buildParts.push({ part: '', serial: '', qty: '', price: '', extended: '' });
                userEditedKeys.add('buildParts');
                renderCustomerBuildPartsEditor();
                persistTicketDraft();
                scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 850);
            });
        }

        [
            [chargeDiagInputEl, 'diagnosticFee'],
            [chargeSvcInputEl, 'serviceCharge'],
            [chargeNoteInputEl, 'chargeNote'],
        ].forEach(([el, key]) => {
            if (!el) return;
            ['keydown', 'keyup', 'keypress'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
            el.addEventListener('input', () => {
                unifiedValues[key] = el.value;
                userEditedKeys.add(key);
                if (key !== 'chargeNote') syncManualChargePrice();
                if (key === 'diagnosticFee' && fieldsEl && typeof fieldsEl._refreshTriChecks === 'function') {
                    fieldsEl._refreshTriChecks();
                }
                updateCustomerPartsTotalsUi();
                refreshSummaryStrip();
                persistTicketDraft();
                scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 850);
            });
        });

        function refreshCategoryUi() {
            const stockActive = isStockMode();
            const isBuild = ticketCategory === 'build';

            catBtns.forEach((btn) => {
                btn.classList.toggle('active', btn.getAttribute('data-cat-btn') === ticketCategory);
            });
            if (buildSourceBarEl) buildSourceBarEl.hidden = !isBuild;
            buildSourceBtns.forEach((btn) => {
                btn.classList.toggle('active', btn.getAttribute('data-build-src') === buildSource);
            });

            refreshSectionVisibility();
            if (ownershipWarnEl && stockActive) ownershipWarnEl.hidden = true;
            if (resetBtn) resetBtn.hidden = stockActive;

            if (miniTitleEl) {
                miniTitleEl.textContent = stockActive
                    ? 'Stock Build'
                    : (isBuild ? 'Build Ticket' : 'Ticket Menu');
            }
            if (badgeEl) {
                badgeEl.textContent = stockActive ? stockCtrl.getSummaryInfo().ticketId : sessionTicketId;
            }
            if (!stockActive) {
                renderCustomerBuildPartsEditor();
            }
            if (stockActive) {
                stockCtrl.refreshFromStorage();
            }
            updateStockFooterLabels();
            lastSummaryKey = '';
            refreshSummaryStrip();
            if (!stockActive) refreshOwnershipBanner(getTicketDialog());
            requestAnimationFrame(() => applyWrapperPos(menuPos));
        }

        catBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextCat = btn.getAttribute('data-cat-btn') === 'build' ? 'build' : 'customer';
                if (nextCat === ticketCategory) return;
                const prevMode = ticketCategory === 'build' ? 'build' : 'customer';
                ticketCategory = nextCat;
                if (ticketCategory === 'build' && !unifiedValues.requestType) {
                    unifiedValues.requestType = 'Upgrade / custom build';
                    userEditedKeys.add('requestType');
                    applyFieldToDom('requestType', unifiedValues.requestType);
                }
                if (ticketCategory === 'build' && !unifiedValues.category) {
                    unifiedValues.category = 'Components & upgrades';
                    userEditedKeys.add('category');
                    applyFieldToDom('category', unifiedValues.category);
                }
                refreshCategoryUi();
                persistTicketDraft();
                if (!isStockMode()) {
                    const prevModeKey = prevMode + ':' + String(sessionTicketId || '').trim();
                    scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 500, prevModeKey);
                }
            });
        });

        buildSourceBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextSrc = btn.getAttribute('data-build-src') === 'stock' ? 'stock' : 'customer';
                if (nextSrc === buildSource) return;
                buildSource = nextSrc;
                if (buildSource === 'stock') {
                    const techSeed = (unifiedValues.techAssigned && unifiedValues.techAssigned !== 'Unassigned')
                        ? unifiedValues.techAssigned
                        : (getMyProfileName() || 'Unassigned');
                    stockCtrl.seedDefaults(unifiedValues.branch || syncAssignedStoreFromDom(), techSeed);
                } else {
                    scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 500);
                }
                refreshCategoryUi();
                persistTicketDraft();
            });
        });

        // --- 9D. Autoscale & Photos Sub-Popup
        const autoscaleSummary = box.querySelector('.autoscale-summary');
        let autoscaleWrapper = null;
        let autoscaleBox = null;
        let autoscalePopupApi = null;

        function loadAutoscalePos() {
            try {
                const raw = localStorage.getItem(AUTOSCALE_POS_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Number.isFinite(Number(parsed && parsed.left)) && Number.isFinite(Number(parsed && parsed.top))) {
                        return { left: Number(parsed.left), top: Number(parsed.top) };
                    }
                }
            } catch (_) {}
            const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
            const preferredLeft = menuPos.left + 576;
            if (preferredLeft + 390 < vw - 12) {
                return { left: preferredLeft, top: menuPos.top };
            }
            return { left: Math.max(16, menuPos.left + 24), top: Math.max(16, menuPos.top + 56) };
        }

        function saveAutoscalePos(pos) {
            try {
                localStorage.setItem(AUTOSCALE_POS_KEY, JSON.stringify({ left: Math.round(pos.left), top: Math.round(pos.top) }));
            } catch (_) {}
        }

        let lastSummaryKey = '';
        function refreshSummaryStrip() {
            if (isStockMode()) {
                const info = stockCtrl.getSummaryInfo();
                const nextKey = ['STK', info.sysTitle, info.bits.join('|'), info.qCount, info.pagesCount, info.editingId].join('::');
                if (nextKey === lastSummaryKey) return;
                lastSummaryKey = nextKey;

                if (summaryCustomerEl) summaryCustomerEl.textContent = 'FROM STOCK · ' + info.sysTitle;
                if (summarySubEl) summarySubEl.textContent = info.bits.join(' · ');
                if (summaryModeTag) {
                    summaryModeTag.textContent = 'Stock Build';
                    summaryModeTag.classList.add('transfer');
                }
                if (summaryPartsTag) summaryPartsTag.hidden = true;
                if (summarySigTag) {
                    summarySigTag.textContent = info.qCount > 0
                        ? info.qCount + ' Queued · ' + info.pagesCount + 'p'
                        : 'Draft Only';
                    summarySigTag.classList.toggle('ok', info.qCount > 0);
                }
                if (toolsCopyIdMetaEl) toolsCopyIdMetaEl.textContent = info.ticketId;
                return;
            }

            if (summaryPartsTag) summaryPartsTag.hidden = false;
            const cust = String(unifiedValues.customer || '').trim() || 'Walk-in Customer';
            const phone = String(unifiedValues.phone || '').trim();
            const bits = [
                String(unifiedValues.device || '').trim(),
                String(unifiedValues.branch || '').trim(),
                String(unifiedValues.price || '').trim(),
            ].filter(Boolean);
            const transferOn = isTransferActive(unifiedValues);
            const isBuild = ticketCategory === 'build';
            const activeSlots = getActiveSignatureSlots(unifiedValues);
            const signedCount = activeSlots.filter((s) => Boolean(capturedSignatures[s])).length;
            const dropOffChecked = Boolean(customerDroppedOffSigned && !capturedSignatures.customer);
            const dropOffReady = dropOffChecked && attachedImages.length > 0;
            const partsList = sanitizeBuildParts(unifiedValues.buildParts);
            const filledPartsCount = partsList.filter((p) => p.part.trim() || p.serial.trim() || p.price.trim()).length;
            const partTotals = computeBuildPartsTotals(partsList);
            const diagNum = parseMoneyNumber(unifiedValues.diagnosticFee);
            const svcNum = parseMoneyNumber(unifiedValues.serviceCharge);
            const chargesTotal = partTotals.extendedSum + (Number.isFinite(diagNum) ? diagNum : 0) + (Number.isFinite(svcNum) ? svcNum : 0);
            const nextKey = [
                cust, phone, bits.join('|'), transferOn ? '1' : '0', isBuild ? 'B' : 'C',
                signedCount, activeSlots.length, dropOffChecked ? (dropOffReady ? 'D1' : 'D0') : '0',
                filledPartsCount, chargesTotal.toFixed(2), sessionTicketId,
            ].join('::');
            if (nextKey === lastSummaryKey) return;
            lastSummaryKey = nextKey;

            if (summaryCustomerEl) {
                summaryCustomerEl.textContent = phone ? cust + ' · ' + phone : cust;
            }
            if (summarySubEl) {
                summarySubEl.textContent = bits.length ? bits.join(' · ') : 'Ready to sync ticket fields';
            }
            if (summaryModeTag) {
                summaryModeTag.textContent = isBuild
                    ? (transferOn ? 'Build+Xfer' : 'Build')
                    : (transferOn ? 'Transfer' : 'Service');
                summaryModeTag.classList.toggle('transfer', transferOn || isBuild);
            }
            if (summaryPartsTag) {
                if (chargesTotal > 0) {
                    summaryPartsTag.textContent = (filledPartsCount > 0 ? filledPartsCount + 'P · ' : '') + 'TT$ ' + formatMoneyAmount(chargesTotal);
                    summaryPartsTag.classList.add('ok');
                } else {
                    summaryPartsTag.textContent = 'Parts: ' + filledPartsCount;
                    summaryPartsTag.classList.toggle('ok', filledPartsCount > 0);
                }
            }
            if (summarySigTag) {
                if (signedCount === activeSlots.length) {
                    summarySigTag.textContent = signedCount + '/' + activeSlots.length + ' Signed ✓';
                    summarySigTag.classList.add('ok');
                } else if (dropOffReady) {
                    summarySigTag.textContent = 'Drop-Off Signed ✓';
                    summarySigTag.classList.add('ok');
                } else if (dropOffChecked) {
                    summarySigTag.textContent = 'Drop-Off · Need Photo';
                    summarySigTag.classList.remove('ok');
                } else {
                    summarySigTag.textContent = signedCount + '/' + activeSlots.length + ' Sigs';
                    summarySigTag.classList.remove('ok');
                }
            }
            if (tabSignBadgeEl) {
                const sigDone = signedCount === activeSlots.length || dropOffReady;
                tabSignBadgeEl.textContent = sigDone ? '✓' : (signedCount + '/' + activeSlots.length);
                tabSignBadgeEl.classList.toggle('ok', sigDone);
            }
            if (toolsCopyIdMetaEl) toolsCopyIdMetaEl.textContent = sessionTicketId;
        }

        function refreshAutoscaleUi() {
            const preset = AUTOSCALE_PRESETS[autoscalePreset] || AUTOSCALE_PRESETS.autoscale;
            const photoCount = attachedImages.length;
            const photoPart = photoCount > 0 ? ' · ' + photoCount + ' photo' + (photoCount > 1 ? 's' : '') : ' · No photos';
            if (autoscaleSummary) {
                if (autoscaleEnabled) {
                    autoscaleSummary.textContent = 'Autoscale ON (' + preset.maxDim + 'px max)' + photoPart;
                    autoscaleSummary.classList.add('ok');
                } else {
                    autoscaleSummary.textContent = 'Autoscale OFF (Original)' + photoPart;
                    autoscaleSummary.classList.remove('ok');
                }
            }
            if (openAutoscaleBtn) {
                openAutoscaleBtn.textContent = photoCount > 0 ? 'Autoscale & Photos (' + photoCount + ') ↗' : 'Autoscale & Photos ↗';
            }
            if (toolsPhotosMetaEl) {
                toolsPhotosMetaEl.textContent = photoCount > 0 ? photoCount + ' photo' + (photoCount > 1 ? 's' : '') : '0';
            }
            if (autoscalePopupApi) autoscalePopupApi.refresh();
            refreshSummaryStrip();
            renderSendBarState();
        }

        async function reprocessAttachedImages() {
            const maxDim = (AUTOSCALE_PRESETS[autoscalePreset] || AUTOSCALE_PRESETS.autoscale).maxDim;
            const next = [];
            for (const item of attachedImages) {
                try {
                    const scaled = await autoscaleImageFile(item.rawFile, autoscaleEnabled, maxDim);
                    next.push(Object.assign({}, item, {
                        processedFile: scaled.file,
                        previewUrl: scaled.previewUrl,
                        origW: scaled.origW,
                        origH: scaled.origH,
                        scaledW: scaled.scaledW,
                        scaledH: scaled.scaledH,
                        wasScaled: scaled.wasScaled,
                    }));
                } catch (_) {
                    next.push(item);
                }
            }
            attachedImages = next;
            refreshAutoscaleUi();
        }

        async function addImageFiles(fileList) {
            const maxDim = (AUTOSCALE_PRESETS[autoscalePreset] || AUTOSCALE_PRESETS.autoscale).maxDim;
            const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith('image/'));
            for (const f of files) {
                try {
                    const scaled = await autoscaleImageFile(f, autoscaleEnabled, maxDim);
                    attachedImages.push({
                        id: Math.random().toString(36).slice(2, 9),
                        rawFile: f,
                        processedFile: scaled.file,
                        previewUrl: scaled.previewUrl,
                        origW: scaled.origW,
                        origH: scaled.origH,
                        scaledW: scaled.scaledW,
                        scaledH: scaled.scaledH,
                        wasScaled: scaled.wasScaled,
                        customName: stripImageExt(f.name),
                    });
                } catch (_) {}
            }
            refreshAutoscaleUi();
        }

        function closeAutoscalePopup() {
            if (!autoscaleWrapper) return;
            if (autoscalePopupApi && typeof autoscalePopupApi.cleanup === 'function') {
                try { autoscalePopupApi.cleanup(); } catch (_) {}
            }
            if (autoscaleBox) themedBoxes.delete(autoscaleBox);
            closePopoverWrapper(autoscaleWrapper);
            autoscaleWrapper = null;
            autoscaleBox = null;
            autoscalePopupApi = null;
        }

        function openAutoscalePopup() {
            if (autoscaleWrapper && autoscaleWrapper.isConnected) {
                openPopover(autoscaleWrapper, true);
                if (autoscalePopupApi) autoscalePopupApi.refresh();
                return;
            }
            let autoPos = loadAutoscalePos();
            const aWrap = makePopoverWrapper('tm-autoscale-wrapper', {
                top: autoPos.top + 'px',
                left: autoPos.left + 'px',
                right: 'auto',
            });
            const aShadow = aWrap.attachShadow({ mode: 'open' });
            const autoCss = BASE_CSS + `
                .auto-box {
                    width: 400px;
                    max-width: calc(100vw - 24px);
                    max-height: calc(100vh - 24px);
                    display: flex;
                    flex-direction: column;
                }
                .auto-head {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 10px;
                    padding: 9px 12px;
                    background: var(--th-surface, #202025);
                    border-bottom: 1px solid var(--th-line);
                    cursor: grab;
                    user-select: none;
                    touch-action: none;
                }
                .auto-head.dragging { cursor: grabbing; }
                .auto-title-wrap { display: flex; align-items: center; gap: 7px; min-width: 0; }
                .drag-grip { color: var(--th-muted, #a1a1aa); font-size: 14px; line-height: 1; letter-spacing: -1px; opacity: 0.78; }
                .auto-title { font-size: 13px; font-weight: 700; color: var(--th-accent-text, #fde68a); white-space: nowrap; }
                .auto-badge { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--th-muted); }
                .auto-body { padding: 12px 13px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
                .auto-card {
                    padding: 10px 11px;
                    border-radius: var(--th-btn-radius);
                    border: 1px solid var(--th-line);
                    background: var(--th-input-bg);
                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                }
                .auto-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
                .auto-check { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600; color: var(--th-text); cursor: pointer; }
                .auto-check input { accent-color: var(--th-accent); cursor: pointer; width: 15px; height: 15px; }
                .auto-pill { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: var(--th-muted); }
                .auto-pill.ok { color: #34d399; font-weight: 600; }
                .auto-select {
                    width: 100%; background: var(--th-surface); color: var(--th-text);
                    border: 1px solid var(--th-line); border-radius: var(--th-btn-radius);
                    padding: 6.5px 9px; font: inherit; font-size: 12px;
                }
                .auto-select:focus { outline: none; border-color: var(--th-accent); }
                .auto-preset-desc { font-size: 11px; color: var(--th-muted); line-height: 1.35; }
                .img-dropzone {
                    border: 1.5px dashed var(--th-border, rgba(245, 196, 81, 0.4));
                    border-radius: 8px;
                    padding: 12px;
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    background: rgba(0, 0, 0, 0.16);
                    transition: border-color 0.15s ease, background 0.15s ease;
                }
                .img-dropzone.drag-over { border-color: var(--th-accent); background: var(--th-accent-soft); }
                .img-drop-hint { font-size: 11.5px; color: var(--th-muted); line-height: 1.35; }
                .img-list { display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow-y: auto; }
                .img-list[hidden] { display: none; }
                .img-item {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    padding: 6px 8px;
                    border-radius: 6px;
                    background: var(--th-surface, #1c1c21);
                    border: 1px solid var(--th-line);
                }
                .img-thumb-btn {
                    padding: 0;
                    border: 1px solid var(--th-line);
                    background: #000;
                    border-radius: 5px;
                    width: 42px;
                    height: 42px;
                    flex-shrink: 0;
                    overflow: hidden;
                    cursor: zoom-in;
                    position: relative;
                }
                .img-thumb-btn:hover { border-color: var(--th-accent); }
                .img-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
                .img-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
                .img-name-row { display: flex; align-items: center; gap: 4px; min-width: 0; }
                .img-name-input {
                    flex: 1;
                    min-width: 0;
                    background: var(--th-input-bg, rgba(0, 0, 0, 0.28));
                    color: var(--th-text, #f4f4f5);
                    border: 1px solid var(--th-line);
                    border-radius: 5px;
                    padding: 3px 6px;
                    font: inherit;
                    font-size: 11.5px;
                    font-weight: 500;
                }
                .img-name-input:focus {
                    outline: none;
                    border-color: var(--th-accent);
                    background: var(--th-input-focus-bg);
                }
                .img-ext {
                    font-family: ui-monospace, Menlo, monospace;
                    font-size: 10px;
                    color: var(--th-muted);
                    flex-shrink: 0;
                }
                .img-dims { font-family: ui-monospace, Menlo, monospace; font-size: 10px; color: var(--th-accent-text); }
                .img-actions { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
                .img-zoom-btn {
                    padding: 3px 7px;
                    font-size: 12px;
                    line-height: 1.1;
                    color: var(--th-text);
                }
                .img-zoom-btn:hover { color: var(--th-accent-text); border-color: var(--th-accent-border); }
                .img-rm { padding: 3px 7px; font-size: 12px; border: none; background: transparent; color: var(--th-muted); }
                .img-rm:hover { color: #f87171; background: rgba(248, 113, 113, 0.12); }
                .img-lightbox {
                    position: fixed;
                    inset: 0;
                    z-index: 9999;
                    background: rgba(8, 10, 14, 0.86);
                    backdrop-filter: blur(5px);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 20px;
                }
                .img-lightbox[hidden] { display: none; }
                .img-lightbox-card {
                    width: min(860px, 92vw);
                    max-height: 90vh;
                    display: flex;
                    flex-direction: column;
                    background: var(--th-solid-bg, var(--th-bg, #17171a));
                    color: var(--th-text, #f4f4f5);
                    border: 1px solid var(--th-accent-border, rgba(245, 196, 81, 0.45));
                    border-radius: var(--th-radius, 12px);
                    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.75);
                    overflow: hidden;
                }
                .img-lightbox-head {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 10px;
                    padding: 10px 14px;
                    background: var(--th-surface, #202025);
                    border-bottom: 1px solid var(--th-line);
                }
                .img-lightbox-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
                .img-lightbox-title { font-size: 13px; font-weight: 700; color: var(--th-accent-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .img-lightbox-sub { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--th-muted); }
                .img-lightbox-stage {
                    flex: 1;
                    min-height: 220px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 14px;
                    background: #090b0f;
                    overflow: auto;
                }
                .img-lightbox-img {
                    max-width: 100%;
                    max-height: 68vh;
                    object-fit: contain;
                    border-radius: 6px;
                    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
                }
                .img-lightbox-foot {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    padding: 9px 14px;
                    background: var(--th-surface, #202025);
                    border-top: 1px solid var(--th-line);
                }
                .img-lightbox-nav { display: flex; align-items: center; gap: 6px; }
                .auto-foot {
                    display: flex; align-items: center; gap: 8px;
                    padding: 10px 13px; background: var(--th-surface); border-top: 1px solid var(--th-line);
                }
                .auto-msg-textarea {
                    width: 100%;
                    box-sizing: border-box;
                    background: var(--th-surface, #1b1b20);
                    color: var(--th-text, #f4f4f5);
                    border: 1px solid var(--th-line);
                    border-radius: 6px;
                    padding: 6px 8px;
                    font: inherit;
                    font-size: 11.5px;
                    line-height: 1.35;
                    resize: vertical;
                    min-height: 54px;
                }
                .auto-msg-textarea:focus {
                    outline: none;
                    border-color: var(--th-accent);
                    background: var(--th-input-focus-bg);
                }
                .auto-foot button[data-auto-act="send"] { flex: 1; }
                .auto-foot button[data-auto-act="cancel-send"][hidden] { display: none; }
            `;

            const aBox = document.createElement('div');
            aBox.className = 'box auto-box';
            aBox.innerHTML =
                '<div class="auto-head" title="Drag to move Autoscale popup">' +
                    '<div class="auto-title-wrap">' +
                        '<span class="drag-grip" aria-hidden="true">&#8942;&#8942;</span>' +
                        '<span class="auto-title">Autoscale &amp; Photos</span>' +
                        '<span class="auto-badge">' + escapeHtml(sessionTicketId) + '</span>' +
                    '</div>' +
                    '<button type="button" data-auto-act="close">&times; Close</button>' +
                '</div>' +
                '<div class="auto-body">' +
                    '<div class="auto-card">' +
                        '<div class="auto-row">' +
                            '<label class="auto-check"><input type="checkbox" class="autoscale-toggle" /><span>Autoscale form &amp; photos</span></label>' +
                            '<span class="auto-pill autoscale-pill">ON · 1224px</span>' +
                        '</div>' +
                        '<select class="auto-select autoscale-preset-select"></select>' +
                        '<div class="auto-preset-desc"></div>' +
                    '</div>' +
                    '<div class="auto-card">' +
                        '<div class="auto-row">' +
                            '<span class="auto-title" style="font-size:12px;">Photo Attachments</span>' +
                            '<button type="button" data-img-act="clear-all" hidden>Clear All</button>' +
                        '</div>' +
                        '<div class="img-dropzone">' +
                            '<span class="img-drop-hint">Drop or pick device photos here to rename, preview &amp; attach</span>' +
                            '<button type="button" data-img-act="pick">+ Add Images</button>' +
                            '<input type="file" class="extra-img-input" accept="image/*" multiple hidden />' +
                        '</div>' +
                        '<div class="img-list" hidden></div>' +
                    '</div>' +
                    '<div class="auto-card">' +
                        '<div class="auto-row">' +
                            '<span class="auto-title" style="font-size:12px;">Chat Message (editable before sending)</span>' +
                            '<div style="display:flex;align-items:center;gap:6px;">' +
                                '<span class="auto-pill auto-msg-mode">Auto</span>' +
                                '<button type="button" data-auto-act="reset-msg" style="padding:2px 7px;font-size:10.5px;" hidden>Reset</button>' +
                            '</div>' +
                        '</div>' +
                        '<textarea class="auto-msg-textarea" rows="3" placeholder="Message to post in ticket chat..."></textarea>' +
                    '</div>' +
                '</div>' +
                '<div class="auto-foot">' +
                    '<button type="button" data-auto-act="send" class="primary" disabled>Send Images to Chat</button>' +
                    '<button type="button" data-auto-act="cancel-send" class="danger" hidden>Cancel</button>' +
                    '<button type="button" data-auto-act="close">Done</button>' +
                '</div>';

            const lightboxEl = document.createElement('div');
            lightboxEl.className = 'img-lightbox';
            lightboxEl.hidden = true;
            lightboxEl.innerHTML =
                '<div class="img-lightbox-card" role="dialog" aria-modal="true">' +
                    '<div class="img-lightbox-head">' +
                        '<div class="img-lightbox-meta">' +
                            '<span class="img-lightbox-title">Image Preview</span>' +
                            '<span class="img-lightbox-sub"></span>' +
                        '</div>' +
                        '<button type="button" data-lb-act="close">&times; Close</button>' +
                    '</div>' +
                    '<div class="img-lightbox-stage"><img class="img-lightbox-img" alt="Enlarged image preview" /></div>' +
                    '<div class="img-lightbox-foot">' +
                        '<div class="img-lightbox-nav">' +
                            '<button type="button" data-lb-act="prev">&#8592; Prev</button>' +
                            '<span class="img-lightbox-count auto-pill">1 / 1</span>' +
                            '<button type="button" data-lb-act="next">Next &#8594;</button>' +
                        '</div>' +
                        '<button type="button" data-lb-act="close" class="primary">Done</button>' +
                    '</div>' +
                '</div>';

            themedBoxes.add(aBox);
            applyThemeToBox(aBox);

            const aHead = aBox.querySelector('.auto-head');
            const aToggle = aBox.querySelector('.autoscale-toggle');
            const aPill = aBox.querySelector('.autoscale-pill');
            const aSelect = aBox.querySelector('.autoscale-preset-select');
            const aDesc = aBox.querySelector('.auto-preset-desc');
            const aDrop = aBox.querySelector('.img-dropzone');
            const aPick = aBox.querySelector('[data-img-act="pick"]');
            const aClearAll = aBox.querySelector('[data-img-act="clear-all"]');
            const aInput = aBox.querySelector('.extra-img-input');
            const aList = aBox.querySelector('.img-list');
            const aMsgInput = aBox.querySelector('.auto-msg-textarea');
            const aMsgMode = aBox.querySelector('.auto-msg-mode');
            const aMsgReset = aBox.querySelector('[data-auto-act="reset-msg"]');
            const aSendBtn = aBox.querySelector('[data-auto-act="send"]');
            const aCancelBtn = aBox.querySelector('[data-auto-act="cancel-send"]');
            const lbTitle = lightboxEl.querySelector('.img-lightbox-title');
            const lbSub = lightboxEl.querySelector('.img-lightbox-sub');
            const lbImg = lightboxEl.querySelector('.img-lightbox-img');
            const lbCount = lightboxEl.querySelector('.img-lightbox-count');
            const lbPrev = lightboxEl.querySelector('[data-lb-act="prev"]');
            const lbNext = lightboxEl.querySelector('[data-lb-act="next"]');
            let lightboxIndex = -1;

            function closeImageLightbox() {
                lightboxIndex = -1;
                lightboxEl.hidden = true;
                if (lbImg) lbImg.removeAttribute('src');
            }

            function renderImageLightbox() {
                if (lightboxIndex < 0 || !attachedImages.length) {
                    closeImageLightbox();
                    return;
                }
                if (lightboxIndex >= attachedImages.length) lightboxIndex = attachedImages.length - 1;
                const item = attachedImages[lightboxIndex];
                const srcFile = item.processedFile || item.rawFile;
                const ext = getImageFileExt(srcFile);
                const fullName = sanitizeImageBaseName(item.customName, item.rawFile && item.rawFile.name) + '.' + ext;
                const dimsText = item.wasScaled
                    ? item.origW + '×' + item.origH + ' → ' + item.scaledW + '×' + item.scaledH
                    : item.origW + '×' + item.origH + ' (original)';
                if (lbTitle) lbTitle.textContent = fullName;
                if (lbSub) lbSub.textContent = dimsText;
                if (lbImg) lbImg.src = item.previewUrl;
                if (lbCount) lbCount.textContent = (lightboxIndex + 1) + ' / ' + attachedImages.length;
                if (lbPrev) lbPrev.disabled = attachedImages.length <= 1;
                if (lbNext) lbNext.disabled = attachedImages.length <= 1;
                lightboxEl.hidden = false;
            }

            function openImageLightbox(index) {
                if (!attachedImages.length) return;
                lightboxIndex = Math.max(0, Math.min(index, attachedImages.length - 1));
                renderImageLightbox();
            }

            lightboxEl.addEventListener('click', (e) => {
                if (e.target === lightboxEl) closeImageLightbox();
            });
            lightboxEl.querySelectorAll('[data-lb-act="close"]').forEach((btn) => {
                btn.addEventListener('click', closeImageLightbox);
            });
            if (lbPrev) {
                lbPrev.addEventListener('click', () => {
                    if (!attachedImages.length) return;
                    lightboxIndex = (lightboxIndex - 1 + attachedImages.length) % attachedImages.length;
                    renderImageLightbox();
                });
            }
            if (lbNext) {
                lbNext.addEventListener('click', () => {
                    if (!attachedImages.length) return;
                    lightboxIndex = (lightboxIndex + 1) % attachedImages.length;
                    renderImageLightbox();
                });
            }

            Object.entries(AUTOSCALE_PRESETS).forEach(([k, v]) => {
                const opt = document.createElement('option');
                opt.value = k;
                opt.textContent = v.label;
                aSelect.appendChild(opt);
            });

            function applyAutoPos(pos) {
                const clamped = clampMenuPos(pos, aBox);
                autoPos = clamped;
                aWrap.style.setProperty('left', Math.round(clamped.left) + 'px', 'important');
                aWrap.style.setProperty('top', Math.round(clamped.top) + 'px', 'important');
                aWrap.style.setProperty('right', 'auto', 'important');
            }

            let aDrag = null;
            aHead.addEventListener('pointerdown', (e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (e.target && e.target.closest && e.target.closest('button')) return;
                aDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origLeft: autoPos.left, origTop: autoPos.top, moved: false };
                aHead.classList.add('dragging');
                try { aHead.setPointerCapture(e.pointerId); } catch (_) {}
            });
            aHead.addEventListener('pointermove', (e) => {
                if (!aDrag || e.pointerId !== aDrag.pointerId) return;
                const dx = e.clientX - aDrag.startX;
                const dy = e.clientY - aDrag.startY;
                if (!aDrag.moved && Math.hypot(dx, dy) < 4) return;
                aDrag.moved = true;
                applyAutoPos({ left: aDrag.origLeft + dx, top: aDrag.origTop + dy });
            });
            const finishADrag = (e) => {
                if (!aDrag || (e && e.pointerId !== undefined && e.pointerId !== aDrag.pointerId)) return;
                const wasMoved = aDrag.moved;
                try { aHead.releasePointerCapture(aDrag.pointerId); } catch (_) {}
                aDrag = null;
                aHead.classList.remove('dragging');
                if (wasMoved) saveAutoscalePos(autoPos);
            };
            aHead.addEventListener('pointerup', finishADrag);
            aHead.addEventListener('pointercancel', finishADrag);

            function renderPopupContent() {
                aToggle.checked = autoscaleEnabled;
                aSelect.value = autoscalePreset;
                aSelect.disabled = !autoscaleEnabled;
                const preset = AUTOSCALE_PRESETS[autoscalePreset] || AUTOSCALE_PRESETS.autoscale;
                const formW = preset.widthOverride > 0 ? preset.widthOverride : Math.round(FORM_PAGE_W * preset.formScale);
                const formH = Math.round(formW * (FORM_PAGE_H / FORM_PAGE_W));
                if (autoscaleEnabled) {
                    aPill.textContent = 'ON · ' + preset.maxDim + 'px max';
                    aPill.classList.add('ok');
                    aDesc.textContent = 'Form PNG exports at ' + formW + '×' + formH + 'px; attached photos downscale to max ' + preset.maxDim + 'px.';
                } else {
                    aPill.textContent = 'OFF · Original';
                    aPill.classList.remove('ok');
                    aDesc.textContent = 'Form PNG uses Standard 1× (816×1056px) and attached photos keep their original resolution.';
                }

                const photoCount = attachedImages.length;
                if (aClearAll) aClearAll.hidden = photoCount === 0;
                if (photoCount === 0) {
                    aList.hidden = true;
                    aList.innerHTML = '';
                    closeImageLightbox();
                } else {
                    aList.hidden = false;
                    aList.innerHTML = '';
                    attachedImages.forEach((item, idx) => {
                        const row = document.createElement('div');
                        row.className = 'img-item';
                        const srcFile = item.processedFile || item.rawFile;
                        const ext = getImageFileExt(srcFile);
                        const currentBase = item.customName !== undefined ? item.customName : stripImageExt(item.rawFile && item.rawFile.name);
                        const dimsText = item.wasScaled
                            ? item.origW + '×' + item.origH + ' → ' + item.scaledW + '×' + item.scaledH
                            : item.origW + '×' + item.origH + ' (original)';
                        row.innerHTML =
                            '<button type="button" class="img-thumb-btn" title="Click to enlarge image"><img class="img-thumb" src="' + escapeHtml(item.previewUrl) + '" alt="Attachment" /></button>' +
                            '<div class="img-info">' +
                                '<div class="img-name-row">' +
                                    '<input type="text" class="img-name-input" placeholder="Image name..." title="Name image before sending" />' +
                                    '<span class="img-ext">.' + escapeHtml(ext) + '</span>' +
                                '</div>' +
                                '<span class="img-dims">' + escapeHtml(dimsText) + '</span>' +
                            '</div>' +
                            '<div class="img-actions">' +
                                '<button type="button" class="img-zoom-btn" title="Enlarge image">&#10530;</button>' +
                                '<button type="button" class="img-rm" title="Remove image">&times;</button>' +
                            '</div>';
                        const nameInp = row.querySelector('.img-name-input');
                        if (nameInp) {
                            nameInp.value = currentBase;
                            ['keydown', 'keyup', 'keypress'].forEach((t) => nameInp.addEventListener(t, (e) => e.stopPropagation()));
                            nameInp.addEventListener('input', () => {
                                item.customName = nameInp.value;
                                if (!lightboxEl.hidden && lightboxIndex === idx) renderImageLightbox();
                            });
                        }
                        row.querySelector('.img-thumb-btn').addEventListener('click', () => openImageLightbox(idx));
                        row.querySelector('.img-zoom-btn').addEventListener('click', () => openImageLightbox(idx));
                        row.querySelector('.img-rm').addEventListener('click', () => {
                            attachedImages = attachedImages.filter((x) => x.id !== item.id);
                            if (!lightboxEl.hidden && lightboxIndex >= attachedImages.length) {
                                lightboxIndex = attachedImages.length - 1;
                            }
                            refreshAutoscaleUi();
                        });
                        aList.appendChild(row);
                    });
                    if (!lightboxEl.hidden) renderImageLightbox();
                }

                if (!activeSendAbort && aSendBtn) {
                    const hasCustomerSig = Boolean(capturedSignatures.customer);
                    const canSend = hasCustomerSig || photoCount > 0;
                    aSendBtn.disabled = !canSend;
                    if (hasCustomerSig && photoCount > 0) {
                        aSendBtn.textContent = 'Send Form + Sigs + ' + photoCount + ' Image' + (photoCount > 1 ? 's' : '') + ' to Chat';
                    } else if (customerDroppedOffSigned && !hasCustomerSig && photoCount > 0) {
                        aSendBtn.textContent = 'Send ' + photoCount + ' Signed Photo' + (photoCount > 1 ? 's' : '') + ' to Chat';
                    } else if (photoCount > 0) {
                        aSendBtn.textContent = 'Send ' + photoCount + ' Image' + (photoCount > 1 ? 's' : '') + ' to Chat';
                    } else if (hasCustomerSig) {
                        aSendBtn.textContent = 'Send Form + Sigs to Chat';
                    } else if (customerDroppedOffSigned) {
                        aSendBtn.textContent = 'Attach Signed Photo to Send';
                    } else {
                        aSendBtn.textContent = 'Send Images to Chat';
                    }
                }
                if (typeof syncChatMessageUi === 'function') syncChatMessageUi();
            }

            aToggle.addEventListener('change', () => {
                autoscaleEnabled = aToggle.checked;
                try { localStorage.setItem(AUTOSCALE_PREF_KEY, String(autoscaleEnabled)); } catch (_) {}
                refreshAutoscaleUi();
                reprocessAttachedImages();
            });
            aSelect.addEventListener('change', () => {
                autoscalePreset = aSelect.value;
                try { localStorage.setItem(AUTOSCALE_PRESET_KEY, autoscalePreset); } catch (_) {}
                refreshAutoscaleUi();
                reprocessAttachedImages();
            });
            aPick.addEventListener('click', () => aInput.click());
            aInput.addEventListener('change', () => {
                if (aInput.files && aInput.files.length) {
                    addImageFiles(aInput.files);
                    aInput.value = '';
                }
            });
            if (aClearAll) {
                aClearAll.addEventListener('click', () => {
                    attachedImages = [];
                    closeImageLightbox();
                    refreshAutoscaleUi();
                });
            }
            aDrop.addEventListener('dragover', (e) => { e.preventDefault(); aDrop.classList.add('drag-over'); });
            aDrop.addEventListener('dragleave', () => aDrop.classList.remove('drag-over'));
            aDrop.addEventListener('drop', (e) => {
                e.preventDefault();
                aDrop.classList.remove('drag-over');
                if (e.dataTransfer && e.dataTransfer.files) addImageFiles(e.dataTransfer.files);
            });
            aBox.querySelectorAll('[data-auto-act="close"]').forEach((btn) => {
                btn.addEventListener('click', closeAutoscalePopup);
            });
            if (aCancelBtn) {
                aCancelBtn.addEventListener('click', () => {
                    if (activeSendAbort) activeSendAbort.abort();
                });
            }
            if (aSendBtn) {
                aSendBtn.addEventListener('click', () => triggerChatSend());
            }

            const onLightboxKey = (e) => {
                if (!aWrap.isConnected || lightboxEl.hidden) return;
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    closeImageLightbox();
                } else if (e.key === 'ArrowLeft' && attachedImages.length > 1) {
                    lightboxIndex = (lightboxIndex - 1 + attachedImages.length) % attachedImages.length;
                    renderImageLightbox();
                } else if (e.key === 'ArrowRight' && attachedImages.length > 1) {
                    lightboxIndex = (lightboxIndex + 1) % attachedImages.length;
                    renderImageLightbox();
                }
            };
            window.addEventListener('keydown', onLightboxKey, true);

            if (aMsgInput) {
                ['keydown', 'keyup', 'keypress'].forEach((t) => aMsgInput.addEventListener(t, (e) => e.stopPropagation()));
                aMsgInput.addEventListener('input', () => {
                    chatMessageDraft = aMsgInput.value;
                    chatMessageEdited = true;
                    syncChatMessageUi();
                });
            }
            if (aMsgReset) {
                aMsgReset.addEventListener('click', () => {
                    chatMessageEdited = false;
                    syncChatMessageUi();
                });
            }

            autoscalePopupApi = {
                refresh: renderPopupContent,
                syncMessage: (msgText, isCustom) => {
                    if (aMsgInput && aShadow.activeElement !== aMsgInput && aMsgInput.value !== msgText) {
                        aMsgInput.value = msgText;
                    }
                    if (aMsgMode) aMsgMode.textContent = isCustom ? 'Custom' : 'Auto';
                    if (aMsgReset) aMsgReset.hidden = !isCustom;
                },
                setSendingState: (isSending, labelText) => {
                    if (!aSendBtn || !aCancelBtn) return;
                    aSendBtn.disabled = isSending;
                    if (labelText) aSendBtn.textContent = labelText;
                    aCancelBtn.hidden = !isSending;
                    if (!isSending) renderPopupContent();
                },
                reclamp: () => applyAutoPos(autoPos),
                cleanup: () => {
                    window.removeEventListener('keydown', onLightboxKey, true);
                },
            };

            attachShadowCss(aShadow, autoCss);
            aShadow.append(aBox, lightboxEl);
            openPopover(aWrap, true);
            autoscaleWrapper = aWrap;
            autoscaleBox = aBox;
            renderPopupContent();
            requestAnimationFrame(() => applyAutoPos(autoPos));
        }

        if (openAutoscaleBtn) {
            openAutoscaleBtn.addEventListener('click', () => {
                if (autoscaleWrapper && autoscaleWrapper.isConnected) {
                    closeAutoscalePopup();
                } else {
                    openAutoscalePopup();
                }
            });
        }

        // --- 9E. Phone Signature Bridge & Chat Send
        let capturedSignatures = {};
        let capturedSignatureMeta = {};
        let connectedBridgePort = '';
        let preferredBridgeHost = 'localhost';
        let bridgeSocket = null;
        let bridgePollTimer = null;
        let wsReconnectTimer = null;
        let autoSyncTimer = null;
        let lastSyncedPayloadJson = '';
        let bridgeWasReachable = false;
        let activeSendAbort = null;

        const helperCid = (() => {
            try {
                const k = 'wizz.tm.helper.cid';
                const ex = window.sessionStorage.getItem(k);
                if (ex) return ex;
                const next = 'crm-' + Math.random().toString(36).slice(2, 9);
                window.sessionStorage.setItem(k, next);
                return next;
            } catch {
                return 'crm-' + Math.random().toString(36).slice(2, 9);
            }
        })();

        const sigStatusEl = box.querySelector('.sig-bridge-status');
        const sigSlotsGridEl = box.querySelector('.sig-slots-grid');
        const sigPortInput = box.querySelector('.sig-port-input');
        const sigConnectBtn = box.querySelector('[data-sig-act="connect"]');
        const sigSyncBtn = box.querySelector('[data-sig-act="sync"]');
        const sigViewBtn = box.querySelector('[data-sig-act="view-sigs"]');
        const sigClearBtn = box.querySelector('[data-sig-act="clear"]');
        const dropOffCheckWrap = box.querySelector('.drop-off-signed-check');
        const dropOffSubEl = box.querySelector('.drop-off-signed-sub');
        const dropOffCheckbox = box.querySelector('[data-sig-check="dropped-off"]');
        if (dropOffCheckbox) dropOffCheckbox.checked = Boolean(customerDroppedOffSigned);
        const sigChatMsgInput = box.querySelector('[data-sig-input="chat-message"]');
        const sigChatMsgModeEl = box.querySelector('.chat-msg-mode');
        const sigChatMsgResetBtn = box.querySelector('[data-sig-act="reset-msg"]');
        const sigChatBtn = box.querySelector('[data-sig-act="chat"]');
        const sigCancelSendBtn = box.querySelector('[data-sig-act="cancel-send"]');
        const sigViewerModal = box.querySelector('.sig-viewer-modal');
        const sigViewGrid = box.querySelector('.sig-view-grid');

        function bridgeHttpWithFallback(method, path, bodyObj, timeoutMs) {
            const port = connectedBridgePort || DEFAULT_BRIDGE_PORT;
            const primaryHost = preferredBridgeHost || 'localhost';
            const altHost = primaryHost === 'localhost' ? '127.0.0.1' : 'localhost';
            return bridgeHttpRequest(method, 'http://' + primaryHost + ':' + port + path, bodyObj, timeoutMs)
                .catch((err) => {
                    if (err && err.isHttpError) throw err;
                    return bridgeHttpRequest(method, 'http://' + altHost + ':' + port + path, bodyObj, timeoutMs).then((resp) => {
                        preferredBridgeHost = altHost;
                        return resp;
                    });
                });
        }

        function retrySignatureSlot(slot) {
            delete capturedSignatures[slot];
            delete capturedSignatureMeta[slot];
            renderSigBridgeUi();
            if (!sigViewerModal.hidden) renderSignatureViewerModal();

            if (bridgeSocket && bridgeSocket.readyState === WebSocket.OPEN) {
                try {
                    bridgeSocket.send(JSON.stringify({ type: 'signature:retry', slot, ticketId: sessionTicketId }));
                } catch (_) {}
            }
            if (connectedBridgePort) {
                bridgeHttpWithFallback('POST', '/api/signature/retry', { slot, ticketId: sessionTicketId })
                    .then((resp) => { if (resp && resp.signatures) applyBridgeState(resp); })
                    .catch(() => bridgeHttpWithFallback('POST', '/api/signature/clear', { slot }).catch(() => {}));
            }
            showNotice('Retry Requested', 'Requested fresh signature for ' + (SIGNATURE_SLOT_LABELS[slot] || slot) + '.');
        }

        function renderSignatureViewerModal() {
            if (!sigViewGrid) return;
            const slots = getActiveSignatureSlots(unifiedValues);
            sigViewGrid.innerHTML = '';
            slots.forEach((slot) => {
                const label = SIGNATURE_SLOT_LABELS[slot] || slot;
                const dataUrl = capturedSignatures[slot];
                const meta = capturedSignatureMeta[slot] || {};
                const card = document.createElement('div');
                card.className = 'sig-view-card';
                const timeText = meta.signedAt ? new Date(meta.signedAt).toLocaleTimeString() : (dataUrl ? 'Captured' : 'Waiting');
                card.innerHTML =
                    '<div class="sig-view-head"><span>' + escapeHtml(label) + '</span><span class="panel-meta ' + (dataUrl ? 'ok' : '') + '">' + escapeHtml(timeText) + '</span></div>' +
                    '<div class="sig-view-canvas-box">' +
                        (dataUrl ? '<img src="' + escapeHtml(dataUrl) + '" alt="' + escapeHtml(label) + ' signature" />' : '<span class="sig-view-empty">Awaiting signature</span>') +
                    '</div>' +
                    '<div class="sig-view-actions">' +
                        '<button type="button" class="sig-card-retry">' + (dataUrl ? '↻ Retry' : '↻ Prompt') + '</button>' +
                        (dataUrl ? '<button type="button" class="sig-card-dl">Save PNG</button>' : '') +
                    '</div>';
                card.querySelector('.sig-card-retry').addEventListener('click', () => retrySignatureSlot(slot));
                const dlBtn = card.querySelector('.sig-card-dl');
                if (dlBtn) {
                    dlBtn.addEventListener('click', () => {
                        const a = document.createElement('a');
                        a.href = dataUrl;
                        a.download = sessionTicketId + '-' + slot + '-sig.png';
                        a.click();
                    });
                }
                sigViewGrid.appendChild(card);
            });
        }

        function computeCurrentChatMessage() {
            const hasDigitalSig = Boolean(capturedSignatures.customer);
            const includeForm = hasDigitalSig;
            return buildChatSignedMessage(currentData(), includeForm, attachedImages.length);
        }

        function getEffectiveChatMessage() {
            if (chatMessageEdited && String(chatMessageDraft || '').trim().length > 0) {
                return chatMessageDraft;
            }
            return computeCurrentChatMessage();
        }

        function syncChatMessageUi() {
            const autoMsg = computeCurrentChatMessage();
            const effectiveMsg = chatMessageEdited ? chatMessageDraft : autoMsg;
            if (!chatMessageEdited) chatMessageDraft = autoMsg;
            if (sigChatMsgInput && shadow.activeElement !== sigChatMsgInput && sigChatMsgInput.value !== effectiveMsg) {
                sigChatMsgInput.value = effectiveMsg;
            }
            if (sigChatMsgModeEl) sigChatMsgModeEl.textContent = chatMessageEdited ? 'Custom' : 'Auto';
            if (sigChatMsgResetBtn) sigChatMsgResetBtn.hidden = !chatMessageEdited;
            if (autoscalePopupApi && typeof autoscalePopupApi.syncMessage === 'function') {
                autoscalePopupApi.syncMessage(effectiveMsg, chatMessageEdited);
            }
        }

        if (sigChatMsgInput) {
            ['keydown', 'keyup', 'keypress'].forEach((t) => sigChatMsgInput.addEventListener(t, (e) => e.stopPropagation()));
            sigChatMsgInput.addEventListener('input', () => {
                chatMessageDraft = sigChatMsgInput.value;
                chatMessageEdited = true;
                syncChatMessageUi();
            });
        }
        if (sigChatMsgResetBtn) {
            sigChatMsgResetBtn.addEventListener('click', () => {
                chatMessageEdited = false;
                syncChatMessageUi();
            });
        }

        function renderSendBarState() {
            const hasCustomerSig = Boolean(capturedSignatures.customer);
            const photoCount = attachedImages.length;

            if (dropOffCheckWrap) {
                const needsPhoto = Boolean(customerDroppedOffSigned && !hasCustomerSig && photoCount === 0);
                dropOffCheckWrap.classList.toggle('is-checked', Boolean(customerDroppedOffSigned && !needsPhoto));
                dropOffCheckWrap.classList.toggle('needs-photo', needsPhoto);
                if (dropOffSubEl) {
                    if (needsPhoto) {
                        dropOffSubEl.textContent = 'Attach at least 1 scanned/signed photo in Autoscale & Photos above to enable Send';
                    } else if (customerDroppedOffSigned && !hasCustomerSig && photoCount > 0) {
                        dropOffSubEl.textContent = 'Ready · Sends ' + photoCount + ' attached photo' + (photoCount > 1 ? 's' : '') + ' only (pre-gen form skipped)';
                    } else {
                        dropOffSubEl.textContent = 'Sends attached signed photo(s) only (no generated form PNG)';
                    }
                }
            }

            syncChatMessageUi();
            if (!sigChatBtn) return;
            if (activeSendAbort) return;
            const canSend = hasCustomerSig || photoCount > 0;
            sigChatBtn.disabled = !canSend;
            if (hasCustomerSig && photoCount > 0) {
                sigChatBtn.textContent = 'Send Form + Sigs + ' + photoCount + ' Image' + (photoCount > 1 ? 's' : '') + ' to Chat';
            } else if (hasCustomerSig) {
                sigChatBtn.textContent = 'Send Form + Sigs to Chat';
            } else if (customerDroppedOffSigned && photoCount > 0) {
                sigChatBtn.textContent = 'Send ' + photoCount + ' Signed Photo' + (photoCount > 1 ? 's' : '') + ' to Chat';
            } else if (customerDroppedOffSigned) {
                sigChatBtn.textContent = 'Attach Signed Photo to Send';
            } else if (photoCount > 0) {
                sigChatBtn.textContent = 'Send ' + photoCount + ' Image' + (photoCount > 1 ? 's' : '') + ' to Chat';
            } else {
                sigChatBtn.textContent = 'Send Form + Sigs to Chat';
            }
        }

        if (dropOffCheckbox) {
            dropOffCheckbox.addEventListener('change', () => {
                customerDroppedOffSigned = Boolean(dropOffCheckbox.checked);
                refreshSummaryStrip();
                renderSendBarState();
                flushTicketDraft();
                if (autoscalePopupApi) autoscalePopupApi.refresh();
            });
        }

        let lastBridgeSigKey = '';
        let lastBridgeSlotsKey = '';
        function renderSigBridgeUi() {
            const activeSlots = getActiveSignatureSlots(unifiedValues);
            const signedCount = activeSlots.filter((s) => Boolean(capturedSignatures[s])).length;
            const slotsKey = activeSlots.map((s) => s + ':' + (capturedSignatures[s] ? '1' : '0')).join('|');

            if (sigSlotsGridEl && slotsKey !== lastBridgeSlotsKey) {
                lastBridgeSlotsKey = slotsKey;
                sigSlotsGridEl.innerHTML = '';
                activeSlots.forEach((slot) => {
                    const isSigned = Boolean(capturedSignatures[slot]);
                    const label = SIGNATURE_SLOT_LABELS[slot] || slot;
                    const card = document.createElement('div');
                    card.className = 'sig-slot-card' + (isSigned ? ' is-signed' : '');
                    card.innerHTML =
                        '<div class="sig-slot-info">' +
                            '<span class="sig-slot-name">' + escapeHtml(label) + '</span>' +
                            '<span class="sig-slot-state">' + (isSigned ? '✓ Signed' : 'Waiting') + '</span>' +
                        '</div>' +
                        '<button type="button" class="sig-retry-btn" title="Request fresh signature for ' + escapeHtml(label) + '">↻ Retry</button>';
                    card.querySelector('.sig-retry-btn').addEventListener('click', () => retrySignatureSlot(slot));
                    sigSlotsGridEl.appendChild(card);
                });
            }

            if (sigStatusEl && connectedBridgePort && bridgeWasReachable) {
                const statusText = 'Connected :' + connectedBridgePort + ' · ' + signedCount + '/' + activeSlots.length + ' signed';
                if (sigStatusEl.textContent !== statusText) sigStatusEl.textContent = statusText;
                sigStatusEl.classList.add('ok');
            }
            const totalKeys = Object.keys(capturedSignatures).filter((k) => Boolean(capturedSignatures[k])).length;
            if (sigClearBtn) sigClearBtn.hidden = totalKeys === 0 || !connectedBridgePort;
            if (sigSyncBtn) sigSyncBtn.hidden = !connectedBridgePort;
            if (sigConnectBtn) sigConnectBtn.textContent = connectedBridgePort ? 'Disconnect' : 'Connect';
            if (!sigViewerModal.hidden) renderSignatureViewerModal();
            refreshSummaryStrip();
            renderSendBarState();
        }

        function applyBridgeState(payload) {
            if (payload && payload.signatures && typeof payload.signatures === 'object') {
                const next = {};
                const nextMeta = {};
                const keyParts = [];
                Object.entries(payload.signatures).forEach(([slot, entry]) => {
                    if (SIGNATURE_SLOT_LABELS[slot] && entry && entry.dataUrl) {
                        next[slot] = entry.dataUrl;
                        const signedAt = entry.signedAt || entry.updatedAt || '';
                        nextMeta[slot] = { signedAt: signedAt || null };
                        keyParts.push(slot + ':' + signedAt + ':' + entry.dataUrl.length);
                    }
                });
                const nextSigKey = keyParts.sort().join('|');
                if (nextSigKey === lastBridgeSigKey) {
                    if (sigStatusEl && connectedBridgePort && bridgeWasReachable && !sigStatusEl.classList.contains('ok')) {
                        renderSigBridgeUi();
                    }
                    return;
                }
                lastBridgeSigKey = nextSigKey;
                capturedSignatures = next;
                capturedSignatureMeta = nextMeta;
                renderSigBridgeUi();
            }
        }

        function buildTicketBridgePayload() {
            const d = currentData();
            return {
                ticketId: d.ticketId,
                customer: d.customer,
                device: d.device,
                subject: d.subject,
                branch: d.branch,
                toBranch: d.toBranch,
                techAssigned: d.techAssigned,
                sentToTechnician: d.sentToTechnician,
                price: d.price,
                showAtt: !d.hideAttBox,
            };
        }

        function pushTicketToBridge(force = false) {
            if (!connectedBridgePort) return Promise.resolve(false);
            const payloadObj = buildTicketBridgePayload();
            const payloadJson = JSON.stringify(payloadObj);
            if (!force && payloadJson === lastSyncedPayloadJson) return Promise.resolve(true);
            if (bridgeSocket && bridgeSocket.readyState === WebSocket.OPEN) {
                try { bridgeSocket.send(JSON.stringify({ type: 'ticket:update', ticket: payloadObj })); } catch (_) {}
            }
            return bridgeHttpWithFallback('POST', '/api/signature/ticket', payloadObj)
                .then((resp) => {
                    lastSyncedPayloadJson = payloadJson;
                    bridgeWasReachable = true;
                    if (resp && resp.signatures) applyBridgeState(resp);
                    return true;
                })
                .catch(() => false);
        }

        function scheduleTicketAutoSync(force = false) {
            if (!connectedBridgePort) return;
            if (autoSyncTimer) clearTimeout(autoSyncTimer);
            autoSyncTimer = setTimeout(() => {
                autoSyncTimer = null;
                pushTicketToBridge(force);
            }, force ? 20 : 180);
        }

        function disconnectBridge() {
            connectedBridgePort = '';
            bridgeWasReachable = false;
            lastSyncedPayloadJson = '';
            if (autoSyncTimer) { clearTimeout(autoSyncTimer); autoSyncTimer = null; }
            if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
            if (bridgePollTimer) { clearInterval(bridgePollTimer); bridgePollTimer = null; }
            if (bridgeSocket) { try { bridgeSocket.close(); } catch (_) {} bridgeSocket = null; }
            if (sigStatusEl) { sigStatusEl.textContent = 'Not connected'; sigStatusEl.classList.remove('ok'); }
            renderSigBridgeUi();
        }

        function openBridgeWebSocket(port, hostOverride) {
            if (!connectedBridgePort || connectedBridgePort !== port) return;
            const wsHost = hostOverride || preferredBridgeHost || 'localhost';
            try {
                const wsUrl = 'ws://' + wsHost + ':' + port + '/ws?role=desktop&cid=' + encodeURIComponent(helperCid) + '&app=crm-helper&page=' + encodeURIComponent(location.pathname || '/');
                const ws = new WebSocket(wsUrl);
                bridgeSocket = ws;
                let openedOnce = false;
                ws.onopen = () => {
                    if (connectedBridgePort !== port) { try { ws.close(); } catch (_) {} return; }
                    openedOnce = true;
                    preferredBridgeHost = wsHost;
                    bridgeWasReachable = true;
                    try {
                        ws.send(JSON.stringify({ type: 'peer:hello', clientApp: 'crm-helper', page: location.pathname || '/', signerName: String(unifiedValues.techAssigned || '').trim() }));
                    } catch (_) {}
                    pushTicketToBridge(true);
                    if (typeof pullWizzmailFromSigner === 'function') pullWizzmailFromSigner();
                    renderSigBridgeUi();
                };
                ws.onmessage = (ev) => { try { applyBridgeState(JSON.parse(ev.data)); } catch (_) {} };
                ws.onclose = () => {
                    if (bridgeSocket === ws) bridgeSocket = null;
                    if (!openedOnce && !hostOverride && connectedBridgePort === port) {
                        openBridgeWebSocket(port, wsHost === 'localhost' ? '127.0.0.1' : 'localhost');
                        return;
                    }
                    if (connectedBridgePort === port && !wsReconnectTimer) {
                        wsReconnectTimer = setTimeout(() => { wsReconnectTimer = null; openBridgeWebSocket(port); }, 3000);
                    }
                };
            } catch (_) {}
        }

        function connectToBridge(port) {
            const clean = String(port || '').replace(/[^\d]/g, '') || DEFAULT_BRIDGE_PORT;
            disconnectBridge();
            connectedBridgePort = clean;
            if (sigPortInput && sigPortInput.value !== clean) sigPortInput.value = clean;
            try { localStorage.setItem(BRIDGE_PORT_KEY, clean); } catch (_) {}
            if (sigStatusEl) sigStatusEl.textContent = 'Connecting :' + clean + '...';
            renderSigBridgeUi();

            const pushAndPoll = () => {
                if (connectedBridgePort !== clean) return;
                const statePath = '/api/signature/state?role=desktop&cid=' + encodeURIComponent(helperCid) + '&app=crm-helper&_t=' + Date.now();
                bridgeHttpWithFallback('GET', statePath)
                    .then((state) => {
                        if (connectedBridgePort !== clean) return;
                        const justReconnected = !bridgeWasReachable;
                        bridgeWasReachable = true;
                        applyBridgeState(state);
                        if (justReconnected) {
                            pushTicketToBridge(true);
                            if (typeof pullWizzmailFromSigner === 'function') pullWizzmailFromSigner();
                            lastAutoLogDigest = '';
                            scheduleAutoJsonRecord(hasRealSessionId ? 'opened' : 'created', 180);
                        }
                    })
                    .catch(() => {
                        if (connectedBridgePort !== clean) return;
                        bridgeWasReachable = false;
                        if (sigStatusEl) { sigStatusEl.textContent = 'Waiting on :' + clean; sigStatusEl.classList.remove('ok'); }
                    });
            };

            pushTicketToBridge(true).then(pushAndPoll);
            openBridgeWebSocket(clean);
            bridgePollTimer = setInterval(pushAndPoll, 2500);
        }

        // --- 9F. Live CRM Sync Engine & Event Listeners
        let liveSyncInterval = null;
        let liveObserver = null;
        let scopedSyncTimer = null;

        function scheduleScopedSync() {
            perfMetrics.mutationsHandled += 1;
            if (syncEngineMode === 'legacy') {
                syncFromLiveCrm(false);
                return;
            }
            if (scopedSyncTimer) return;
            scopedSyncTimer = setTimeout(() => {
                scopedSyncTimer = null;
                syncFromLiveCrm(false);
            }, 120);
        }

        function onDialogMutations(records) {
            if (syncEngineMode === 'optimized' && Array.isArray(records)) {
                let hasRelevant = false;
                for (const rec of records) {
                    if (isQolAvatarNode(rec.target)) continue;
                    hasRelevant = true;
                    break;
                }
                if (!hasRelevant) return;
            }
            scheduleScopedSync();
        }

        function bindDialogObserver(dialogEl) {
            if (!dialogEl) return;
            observedDialogEl = dialogEl;
            if (syncEngineMode === 'optimized') {
                clearDomCache();
                domCache.dialog = dialogEl;
                refreshShadowHostCache(dialogEl);
            }
            if (liveObserver) {
                try { liveObserver.disconnect(); } catch (_) {}
                liveObserver = null;
            }
            if (typeof MutationObserver === 'function') {
                liveObserver = new MutationObserver(onDialogMutations);
                liveObserver.observe(dialogEl, syncEngineMode === 'optimized'
                    ? {
                        childList: true,
                        subtree: true,
                        characterData: true,
                        attributes: true,
                        attributeFilter: ['open', 'value', 'selected', 'checked', 'data-ticket-id'],
                    }
                    : {
                        childList: true,
                        subtree: true,
                        characterData: true,
                        attributes: true,
                    });
            }
        }

        function applySyncEngineMode(mode) {
            const nextMode = mode === 'legacy' ? 'legacy' : 'optimized';
            syncEngineMode = nextMode;
            try { localStorage.setItem(SYNC_MODE_KEY, nextMode); } catch (_) {}
            clearDomCache();
            resetPerfMetrics(nextMode);

            if (liveSyncInterval) { clearInterval(liveSyncInterval); liveSyncInterval = null; }
            if (scopedSyncTimer) { clearTimeout(scopedSyncTimer); scopedSyncTimer = null; }
            // Optimized mode relies on MutationObserver + input/change events with a calm 2500ms fallback
            liveSyncInterval = setInterval(() => syncFromLiveCrm(false), nextMode === 'optimized' ? 2500 : 250);

            if (typeof restartOuterWatcher === 'function') restartOuterWatcher();

            const curDialog = getTicketDialog();
            if (curDialog) bindDialogObserver(curDialog);
            refreshSyncModeUi();
            syncFromLiveCrm(false);
        }

        const syncReadoutEl = box.querySelector('.sync-perf-readout');
        const syncModeBtns = box.querySelectorAll('.sync-mode-btn');
        let lastSyncReadoutText = '';
        function refreshSyncModeUi() {
            syncModeBtns.forEach((btn) => {
                btn.classList.toggle('active', btn.getAttribute('data-sync-mode') === syncEngineMode);
            });
            if (toolsSyncMetaEl) {
                toolsSyncMetaEl.textContent = syncEngineMode === 'optimized' ? 'Optimized' : 'Legacy';
            }
            if (syncReadoutEl && perfDiagnosticsOpen) {
                const nextText = (syncEngineMode === 'optimized' ? 'Optimized' : 'Legacy 250ms') +
                    ' · ' + perfMetrics.lastTickNodes + ' nodes / ' + perfMetrics.lastTickMs.toFixed(2) + 'ms';
                if (nextText !== lastSyncReadoutText) {
                    lastSyncReadoutText = nextText;
                    syncReadoutEl.textContent = nextText;
                }
            }
        }
        if (diagDetailsEl) {
            diagDetailsEl.addEventListener('toggle', () => {
                perfDiagnosticsOpen = Boolean(diagDetailsEl.open);
                if (perfDiagnosticsOpen) {
                    lastSyncReadoutText = '';
                    refreshSyncModeUi();
                }
            });
        }
        syncModeBtns.forEach((btn) => {
            btn.addEventListener('click', () => applySyncEngineMode(btn.getAttribute('data-sync-mode')));
        });

        let autoLogTimer = null;
        let lastAutoLogDigest = '';
        function isRecordWorthAutoLogging(data) {
            if (!data || typeof data !== 'object') return false;
            const cust = String(data.customer || '').trim();
            const hasCustomer = Boolean(cust && cust.toLowerCase() !== 'walk-in customer');
            const hasSubject = Boolean(String(data.subject || '').trim());
            const hasDevice = Boolean(String(data.device || '').trim());
            const ser = String(data.serial || '').trim();
            const hasSerial = Boolean(ser && ser.toUpperCase() !== 'N/A');
            const hasParts = Array.isArray(data.buildParts) && data.buildParts.some((p) => String(p.part || '').trim() || String(p.serial || '').trim());
            const hasMoney = hasChargeMoneyValue(data.price) || hasChargeMoneyValue(data.diagnosticFee) || hasChargeMoneyValue(data.serviceCharge);
            return Boolean(hasRealSessionId || hasCustomer || hasSubject || hasDevice || hasSerial || hasParts || hasMoney);
        }
        function buildAutoLogDigest(payload) {
            if (!payload) return '';
            return JSON.stringify([
                payload.recordKey,
                payload.customer,
                payload.phone,
                payload.email,
                payload.branch,
                payload.toBranch,
                payload.techAssigned,
                payload.crmAssignee,
                payload.loggedBy,
                payload.sentToTechnician,
                payload.category,
                payload.device,
                payload.serial,
                payload.subject,
                payload.description,
                payload.workDone,
                payload.chargeNote,
                payload.diagnosticFee,
                payload.serviceCharge,
                payload.price,
                payload.parts,
                payload.disclaimers,
            ]);
        }
        function triggerAutoJsonRecord(actionLabel, replaceKey) {
            if (isStockMode()) return;
            syncMyProfileNameFromDom();
            const data = currentData();
            if (!isRecordWorthAutoLogging(data)) return;
            const payload = buildRecordPayloadFromData(data, actionLabel, replaceKey ? { replaceRecordKey: replaceKey } : null);
            if (!shouldAutoLogRecord(payload)) return;
            const digest = buildAutoLogDigest(payload);
            if (!replaceKey && digest === lastAutoLogDigest) return;
            lastAutoLogDigest = digest;
            logRecordsToBridge(data, actionLabel, replaceKey ? { replaceRecordKey: replaceKey } : null);
        }
        function scheduleAutoJsonRecord(actionLabel = 'opened', delayMs = 700, replaceKey = '') {
            if (isStockMode()) return;
            if (autoLogTimer) { clearTimeout(autoLogTimer); autoLogTimer = null; }
            autoLogTimer = setTimeout(() => {
                autoLogTimer = null;
                triggerAutoJsonRecord(actionLabel, replaceKey);
            }, delayMs);
        }

        function syncFromLiveCrm(forceTicketReset = false) {
            if (!activeCreatePage || activeCreatePage !== wrapper) return;
            syncMyProfileNameFromDom();
            const liveAssignedStore = syncAssignedStoreFromDom();
            const currentDialog = getTicketDialog();
            if (!currentDialog) return;
            const dialogSwapped = Boolean(currentDialog && currentDialog !== observedDialogEl);
            if (dialogSwapped) bindDialogObserver(currentDialog);

            const liveTicketId = readTicketId(currentDialog);
            const nextSnapshot = readLiveCrmSnapshot();

            const idSwitched = Boolean(liveTicketId && liveTicketId !== sessionTicketId);
            const identitySwitched = Boolean(
                !liveTicketId &&
                lastCrmSnapshot.customer &&
                nextSnapshot.customer &&
                nextSnapshot.customer !== lastCrmSnapshot.customer &&
                (nextSnapshot.subject !== lastCrmSnapshot.subject || nextSnapshot.serial !== lastCrmSnapshot.serial)
            );
            const ticketSwitched = Boolean(forceTicketReset || dialogSwapped || idSwitched || identitySwitched);

            let ticketChanged = false;
            let preIdDraftSnapshot = null;
            let preIdTransientKey = '';
            let prevTransientRecordKey = '';
            if (ticketSwitched) {
                const switchingBetweenRealTickets = hasRealSessionId && (idSwitched || dialogSwapped || identitySwitched || forceTicketReset);
                if (!forceTicketReset) {
                    if (switchingBetweenRealTickets) {
                        flushTicketDraft();
                    } else if (idSwitched && !hasRealSessionId) {
                        preIdDraftSnapshot = buildTicketDraftSnapshot();
                        preIdTransientKey = getDraftStorageKey(lastCrmSnapshot);
                        if (sessionTicketId) {
                            const prevMode = ticketCategory === 'build' ? 'build' : 'customer';
                            prevTransientRecordKey = prevMode + ':' + String(sessionTicketId).trim();
                        }
                    }
                }
                lastAutoLogDigest = '';
                if (liveTicketId) { sessionTicketId = liveTicketId; hasRealSessionId = true; }
                else if (forceTicketReset || dialogSwapped || identitySwitched) { sessionTicketId = generateTicketId(); hasRealSessionId = false; }
                unifiedValues.ticketId = sessionTicketId;
                if (badgeEl && !isStockMode()) badgeEl.textContent = sessionTicketId;
                if (createSession) createSession.ticketId = sessionTicketId;
                lastSyncedPayloadJson = '';
                ticketChanged = true;

                if (switchingBetweenRealTickets) {
                    userEditedKeys.clear();
                    customerPartsManualOpen = null;
                    ticketCategory = 'customer';
                    buildSource = 'customer';
                    customerDroppedOffSigned = false;
                    chatMessageDraft = '';
                    chatMessageEdited = false;
                    if (dropOffCheckbox) dropOffCheckbox.checked = false;
                    unifiedValues.workDone = '';
                    unifiedValues.diagnosticFeePaid = '';
                    unifiedValues.itemChecked = 'blank';
                    unifiedValues.transferToServiceCenter = '';
                    unifiedValues.toBranch = '';
                    unifiedValues.sentToTechnician = 'Unassigned';
                    unifiedValues.hideAttBox = true;
                    unifiedValues.disclaimers = [];
                    unifiedValues.equipmentItems = null;
                    unifiedValues.buildParts = [{ part: '', serial: '', qty: '', price: '', extended: '' }];
                    unifiedValues.diagnosticFee = '';
                    unifiedValues.serviceCharge = '';
                    unifiedValues.chargeNote = '';
                    unifiedValues.hasCrmChargeForm = false;
                    capturedSignatures = {};
                    capturedSignatureMeta = {};
                    attachedImages = [];
                    refreshAutoscaleUi();
                    applyFieldToDom('workDone', '');
                    applyFieldToDom('toBranch', '');
                    applyFieldToDom('sentToTechnician', 'Unassigned');
                    if (fieldsEl && typeof fieldsEl._refreshTriChecks === 'function') fieldsEl._refreshTriChecks();
                    if (typeof syncDropdownCheckboxesFromValues === 'function') syncDropdownCheckboxesFromValues(false);
                    if (fieldsEl && typeof fieldsEl._refreshEquipmentEditor === 'function') fieldsEl._refreshEquipmentEditor();
                    if (!isStockMode()) renderCustomerBuildPartsEditor();
                    renderSigBridgeUi();
                    refreshCategoryUi();
                }
            }

            const prevAssignedTech = lastCrmSnapshot.techAssigned || '';
            let categoryUpdated = false;
            syncKeys.forEach((k) => {
                if (k === 'warranty') {
                    const newBool = Boolean(nextSnapshot[k]);
                    const prevBool = Boolean(lastCrmSnapshot[k]);
                    if (ticketSwitched || newBool !== prevBool || (!userEditedKeys.has(k) && newBool !== Boolean(unifiedValues[k]))) {
                        if (unifiedValues[k] !== newBool) ticketChanged = true;
                        unifiedValues[k] = newBool;
                        applyFieldToDom(k, newBool);
                    }
                    lastCrmSnapshot[k] = newBool;
                    return;
                }
                const rawNewVal = nextSnapshot[k] || '';
                const prevVal = lastCrmSnapshot[k] || '';
                const resolvedVal = (k === 'branch' && !rawNewVal) ? liveAssignedStore : rawNewVal;
                if (ticketSwitched || rawNewVal !== prevVal || (!userEditedKeys.has(k) && resolvedVal !== (unifiedValues[k] || ''))) {
                    if ((unifiedValues[k] || '') !== resolvedVal) {
                        ticketChanged = true;
                        if (k === 'category') categoryUpdated = true;
                    }
                    unifiedValues[k] = resolvedVal;
                    applyFieldToDom(k, resolvedVal);
                }
                lastCrmSnapshot[k] = rawNewVal;
            });

            // Sync CRM <form class="charge-form"> parts, diagnostic fee, service charge & change note
            const nextChargePartsJson = JSON.stringify(sanitizeBuildParts(nextSnapshot.chargeParts || []));
            const prevChargePartsJson = JSON.stringify(sanitizeBuildParts(lastCrmSnapshot.chargeParts || []));
            let chargeUiDirty = false;
            if (!userEditedKeys.has('buildParts')) {
                const nextCleanParts = sanitizeBuildParts(nextSnapshot.chargeParts || []);
                const nextPartsArr = nextCleanParts.length > 0
                    ? nextCleanParts
                    : [{ part: '', serial: '', qty: '', price: '', extended: '' }];
                const curCleanParts = sanitizeBuildParts(unifiedValues.buildParts)
                    .filter((p) => p.part.trim() || p.serial.trim() || p.qty.trim() || p.price.trim());
                const curCleanJson = JSON.stringify(curCleanParts);
                const nextCleanJson = JSON.stringify(nextCleanParts);
                if (ticketSwitched || nextChargePartsJson !== prevChargePartsJson || curCleanJson !== nextCleanJson) {
                    if (curCleanJson !== nextCleanJson) {
                        unifiedValues.buildParts = nextPartsArr;
                        ticketChanged = true;
                        chargeUiDirty = true;
                    }
                }
            }
            lastCrmSnapshot.chargeParts = Array.isArray(nextSnapshot.chargeParts) ? nextSnapshot.chargeParts : [];

            ['diagnosticFee', 'serviceCharge', 'chargeNote'].forEach((ck) => {
                const nextV = nextSnapshot[ck] || '';
                const prevV = lastCrmSnapshot[ck] || '';
                if (!userEditedKeys.has(ck) && (ticketSwitched || nextV !== prevV || nextV !== (unifiedValues[ck] || ''))) {
                    if ((unifiedValues[ck] || '') !== nextV) {
                        unifiedValues[ck] = nextV;
                        ticketChanged = true;
                        chargeUiDirty = true;
                    }
                }
                lastCrmSnapshot[ck] = nextV;
            });

            const nextHasChargeForm = Boolean(nextSnapshot.hasCrmChargeForm);
            if (Boolean(unifiedValues.hasCrmChargeForm) !== nextHasChargeForm) {
                unifiedValues.hasCrmChargeForm = nextHasChargeForm;
                chargeUiDirty = true;
            }
            lastCrmSnapshot.hasCrmChargeForm = nextHasChargeForm;

            if (ticketSwitched && !forceTicketReset) {
                const realKey = getDraftStorageKey(nextSnapshot);
                const savedNext = realKey ? getTicketDraft(realKey) : null;
                if (preIdDraftSnapshot) {
                    if (savedNext && savedNext.fields) {
                        Object.entries(savedNext.fields).forEach(([fk, fv]) => {
                            if (!Object.prototype.hasOwnProperty.call(preIdDraftSnapshot.fields || {}, fk) && !userEditedKeys.has(fk)) {
                                applySavedTicketDraft({ fields: { [fk]: fv }, editedKeys: [fk] }, true);
                            }
                        });
                    }
                    flushTicketDraft(nextSnapshot);
                    if (preIdTransientKey && preIdTransientKey !== realKey) {
                        deleteTicketDraft(preIdTransientKey);
                    }
                } else if (savedNext) {
                    applySavedTicketDraft(savedNext, true);
                    chargeUiDirty = false;
                }
            }

            if ((ticketSwitched || categoryUpdated) && typeof fieldsEl._refreshDisclaimerOptions === 'function') {
                fieldsEl._refreshDisclaimerOptions(!userEditedKeys.has('disclaimers'));
            }

            if (chargeUiDirty && !isStockMode()) {
                renderCustomerBuildPartsEditor();
            }

            refreshPrintDisclaimerHint();
            refreshOwnershipBanner(currentDialog);
            refreshSummaryStrip();
            refreshSyncModeUi();
            if (typeof fieldsEl._refreshEquipmentEditor === 'function' && !userEditedKeys.has('equipmentItems')) {
                fieldsEl._refreshEquipmentEditor();
            }
            if (typeof fieldsEl._updateTransferStatus === 'function') fieldsEl._updateTransferStatus();
            if (typeof fieldsEl._refreshTriChecks === 'function') fieldsEl._refreshTriChecks();
            if (ticketSwitched || prevAssignedTech !== (nextSnapshot.techAssigned || '')) {
                checkOwnershipNotice(currentDialog);
            }
            if (ticketSwitched) {
                pushTicketToBridge(true);
                scheduleAutoJsonRecord(hasRealSessionId ? (prevTransientRecordKey ? 'created' : 'opened') : 'created', 180, prevTransientRecordKey);
            } else if (ticketChanged) {
                scheduleTicketAutoSync(false);
                scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 850);
            }
        }

        function resetEditsToCrm() {
            if (draftSaveTimer) {
                clearTimeout(draftSaveTimer);
                draftSaveTimer = null;
            }
            const realKey = getDraftStorageKey(lastCrmSnapshot);
            const ctxKey = getContextDraftKey(lastCrmSnapshot);
            if (realKey) deleteTicketDraft(realKey);
            if (ctxKey && ctxKey !== realKey) deleteTicketDraft(ctxKey);
            if (hasRealSessionId && sessionTicketId) deleteTicketDraft('id:' + String(sessionTicketId).trim());

            userEditedKeys.clear();
            customerPartsManualOpen = null;
            ticketCategory = 'customer';
            buildSource = 'customer';
            customerDroppedOffSigned = false;
            chatMessageDraft = '';
            chatMessageEdited = false;
            if (dropOffCheckbox) dropOffCheckbox.checked = false;
            unifiedValues.workDone = '';
            unifiedValues.diagnosticFeePaid = '';
            unifiedValues.itemChecked = 'blank';
            unifiedValues.transferToServiceCenter = '';
            unifiedValues.toBranch = '';
            unifiedValues.sentToTechnician = 'Unassigned';
            unifiedValues.hideAttBox = true;
            unifiedValues.disclaimers = [];
            unifiedValues.equipmentItems = null;
            applyFieldToDom('workDone', '');
            applyFieldToDom('toBranch', '');
            applyFieldToDom('sentToTechnician', 'Unassigned');
            if (fieldsEl && typeof fieldsEl._refreshTriChecks === 'function') fieldsEl._refreshTriChecks();
            syncFromLiveCrm(true);
            if (typeof syncDropdownCheckboxesFromValues === 'function') syncDropdownCheckboxesFromValues(false);
            if (fieldsEl && typeof fieldsEl._refreshEquipmentEditor === 'function') fieldsEl._refreshEquipmentEditor();
            refreshCategoryUi();
            renderSendBarState();
            showNotice('Reset Complete', 'Cleared saved edits and synced fields back to CRM values.');
        }

        const onLiveCrmEvent = (e) => {
            if (syncEngineMode === 'optimized' && e && e.target && e.target.closest) {
                if (e.target.closest('#tm-create-wrapper, #tm-build-wrapper, #tm-autoscale-wrapper, #tm-notice-wrapper, #tm-changelog-wrapper, #tm-barcode-scan-wrapper, #tm-barcode-gen-wrapper, #tm-charge-warn-wrapper, #tm-theme-editor, #tm-theme-ui, #tm-command-palette')) {
                    return;
                }
            }
            scheduleScopedSync();
        };
        document.addEventListener('input', onLiveCrmEvent, true);
        document.addEventListener('change', onLiveCrmEvent, true);
        if (initialDialogEl) bindDialogObserver(initialDialogEl);
        liveSyncInterval = setInterval(() => syncFromLiveCrm(false), syncEngineMode === 'optimized' ? 2500 : 250);

        if (resetBtn) {
            resetBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                resetEditsToCrm();
            });
        }

        if (sigConnectBtn) {
            sigConnectBtn.addEventListener('click', () => {
                if (connectedBridgePort) disconnectBridge();
                else connectToBridge(sigPortInput ? sigPortInput.value : DEFAULT_BRIDGE_PORT);
            });
        }
        if (sigSyncBtn) {
            sigSyncBtn.addEventListener('click', () => {
                if (!connectedBridgePort) return;
                pushTicketToBridge(true).then((ok) => {
                    showNotice(ok ? 'Ticket Synced' : 'Sync Failed', ok ? 'Sent ' + sessionTicketId + ' to :' + connectedBridgePort : 'Bridge unreachable');
                });
            });
        }
        if (sigViewBtn) {
            sigViewBtn.addEventListener('click', () => {
                renderSignatureViewerModal();
                sigViewerModal.hidden = false;
            });
        }
        box.querySelectorAll('[data-sig-view="close"]').forEach((btn) => {
            btn.addEventListener('click', () => { sigViewerModal.hidden = true; });
        });
        const retryAllBtn = box.querySelector('[data-sig-view="retry-all"]');
        if (retryAllBtn) {
            retryAllBtn.addEventListener('click', () => {
                capturedSignatures = {};
                capturedSignatureMeta = {};
                renderSigBridgeUi();
                renderSignatureViewerModal();
                if (connectedBridgePort) bridgeHttpWithFallback('POST', '/api/signature/clear', {}).catch(() => {});
                showNotice('Retry All', 'Cleared all signature slots for re-capture.');
            });
        }
        if (sigClearBtn) {
            sigClearBtn.addEventListener('click', () => {
                if (!connectedBridgePort) return;
                bridgeHttpWithFallback('POST', '/api/signature/clear', {})
                    .then(() => { capturedSignatures = {}; capturedSignatureMeta = {}; renderSigBridgeUi(); })
                    .catch(() => {});
            });
        }

        if (sigCancelSendBtn) {
            sigCancelSendBtn.addEventListener('click', () => {
                if (activeSendAbort) {
                    activeSendAbort.abort();
                }
            });
        }

        async function triggerChatSend() {
            if (activeSendAbort) return;
            const controller = new AbortController();
            activeSendAbort = controller;
            sigChatBtn.disabled = true;
            sigChatBtn.textContent = 'Preparing...';
            if (sigCancelSendBtn) sigCancelSendBtn.hidden = false;
            if (autoscalePopupApi) autoscalePopupApi.setSendingState(true, 'Preparing...');

            try {
                const extraFiles = attachedImages.map((x) => buildNamedImageFile(x)).filter(Boolean);
                const messageOverride = getEffectiveChatMessage();
                const result = await sendAttachmentsToCrmChat(currentData(), {
                    signal: controller.signal,
                    extraFiles,
                    autoscaleEnabled,
                    autoscalePreset,
                    messageOverride,
                    onTick: (left) => {
                        const msg = 'Sending in ' + left + 's...';
                        sigChatBtn.textContent = msg;
                        if (autoscalePopupApi) autoscalePopupApi.setSendingState(true, msg);
                    },
                });
                chatMessageEdited = false;
                chatMessageDraft = '';
                showNotice('Sent to Chat', 'Sent ' + result.fileCount + ' file(s).\n"' + result.message + '"');
            } catch (err) {
                if (err && err.name === 'AbortError') {
                    showNotice('Send Cancelled', 'Stopped chat send before submitting.');
                } else {
                    showNotice('Send Failed', String(err && err.message ? err.message : err));
                }
            } finally {
                activeSendAbort = null;
                if (sigCancelSendBtn) sigCancelSendBtn.hidden = true;
                if (autoscalePopupApi) autoscalePopupApi.setSendingState(false);
                renderSendBarState();
            }
        }

        if (sigChatBtn) {
            sigChatBtn.addEventListener('click', () => triggerChatSend());
        }

        const guardEl = box.querySelector('.print-guard');
        const guardSubEl = box.querySelector('.print-guard-sub');
        const guardListEl = box.querySelector('.print-guard-list');
        const guardConfirmBtn = box.querySelector('[data-guard-act="confirm"]');
        const guardCancelBtn = box.querySelector('[data-guard-act="cancel"]');

        // --- 9G. Ownership Caution Banner & Charge Modals
        let lastOwnershipBannerKey = '';
        function refreshOwnershipBanner(dialogEl) {
            const info = getAssigneeMismatchInfo(dialogEl || getTicketDialog());
            const avatarUrl = info.mismatch ? readTechAvatarUrl() : '';
            const isUnassigned = !info.assigneeName || info.assigneeName.toLowerCase() === 'unassigned';
            const displayOwner = isUnassigned ? 'Unassigned' : info.assigneeName;
            const profileFirst = info.profileFirstName || getFirstName(info.profileName);
            const nextKey = info.mismatch
                ? ('1|' + displayOwner + '|' + profileFirst + '|' + avatarUrl)
                : '0';
            if (nextKey === lastOwnershipBannerKey) return;
            lastOwnershipBannerKey = nextKey;

            if (info.mismatch) {
                if (ownershipWarnEl) {
                    ownershipWarnEl.hidden = false;
                    const avatarHtml = avatarUrl
                        ? '<img class="ownership-avatar" src="' + escapeHtml(avatarUrl) + '" alt="" />'
                        : '';
                    const profileMetaHtml = profileFirst
                        ? ' <span class="ownership-meta">(<strong>' + escapeHtml(profileFirst) + '</strong>)</span>'
                        : '';
                    ownershipWarnEl.innerHTML =
                        avatarHtml +
                        '<div class="ownership-copy"><strong>⚠ Caution:</strong> This ticket belongs to <strong>' +
                        escapeHtml(displayOwner) + '</strong> — proceed with caution' + profileMetaHtml + '</div>';
                }
                if (miniOwnerPill) {
                    miniOwnerPill.hidden = false;
                    miniOwnerPill.textContent = isUnassigned ? '⚠ Unassigned' : '⚠ ' + getFirstName(displayOwner);
                    miniOwnerPill.title = 'This ticket belongs to ' + displayOwner;
                }
            } else {
                if (ownershipWarnEl) {
                    ownershipWarnEl.hidden = true;
                    ownershipWarnEl.textContent = '';
                }
                if (miniOwnerPill) {
                    miniOwnerPill.hidden = true;
                    miniOwnerPill.textContent = '';
                }
            }
        }

        let chargeWarnWrapper = null;
        let chargeWarnCard = null;

        function closeChargeTotalConfirmModal() {
            if (chargeWarnCard) {
                themedBoxes.delete(chargeWarnCard);
                chargeWarnCard = null;
            }
            if (chargeWarnWrapper) {
                closePopoverWrapper(chargeWarnWrapper);
                chargeWarnWrapper = null;
            }
        }

        function openCrmPartsAndCharges() {
            const info = getChargeTotalInfo(getTicketDialog());
            const { priceEl, summaryEl, detailsEl } = info;
            if (detailsEl) {
                if (!detailsEl.open) {
                    if (summaryEl && typeof summaryEl.click === 'function') {
                        summaryEl.click();
                    }
                    if (!detailsEl.open) {
                        detailsEl.open = true;
                        try { detailsEl.dispatchEvent(new Event('toggle', { bubbles: false })); } catch (_) {}
                    }
                }
            } else if (summaryEl && typeof summaryEl.click === 'function') {
                summaryEl.click();
            }

            const targetEl = detailsEl || summaryEl || priceEl;
            if (!targetEl) return;
            try { targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
            requestAnimationFrame(() => {
                try {
                    const tRect = targetEl.getBoundingClientRect();
                    const bRect = box.getBoundingClientRect();
                    const overlaps = tRect.width > 0 && bRect.width > 0 &&
                        !(bRect.right < tRect.left || bRect.left > tRect.right || bRect.bottom < tRect.top || bRect.top > tRect.bottom);
                    if (overlaps && !box.classList.contains('collapsed')) {
                        setExpanded(false);
                    }
                } catch (_) {}
            });
            try {
                const prevOutline = targetEl.style.outline;
                const prevOffset = targetEl.style.outlineOffset;
                targetEl.style.outline = '2px solid #f59e0b';
                targetEl.style.outlineOffset = '3px';
                setTimeout(() => {
                    try {
                        targetEl.style.outline = prevOutline;
                        targetEl.style.outlineOffset = prevOffset;
                    } catch (_) {}
                }, 2400);
            } catch (_) {}
            if (detailsEl) {
                setTimeout(() => {
                    try {
                        const focusTarget = detailsEl.querySelector('input:not([type="hidden"]):not(:disabled), select:not(:disabled), button:not(:disabled), summary');
                        if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
                    } catch (_) {}
                }, 60);
            }
        }

        function shouldWarnMissingChargeTotal(dialogEl) {
            if (isStockMode()) return false;
            const info = getChargeTotalInfo(dialogEl || getTicketDialog());
            if (!info.found || info.hasMoney) return false;
            if (hasChargeMoneyValue(unifiedValues && unifiedValues.price)) return false;
            return true;
        }

        function openChargeTotalConfirmModal(actionType, onProceed) {
            closeChargeTotalConfirmModal();
            const info = getChargeTotalInfo(getTicketDialog());
            const shownVal = info.rawText || 'Add parts & fees';
            const actionLabel = actionType === 'email' ? 'emailing' : 'printing';

            const wWrap = makePopoverWrapper('tm-charge-warn-wrapper', {
                inset: '0',
                width: '100vw',
                height: '100vh',
                left: '0',
                top: '0',
            });
            const wShadow = wWrap.attachShadow({ mode: 'open' });
            const wCss = BASE_CSS + `
                .warn-backdrop {
                    position: fixed;
                    inset: 0;
                    width: 100vw;
                    height: 100vh;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 20px;
                    background: rgba(8, 10, 15, 0.78);
                    backdrop-filter: blur(4px);
                    -webkit-backdrop-filter: blur(4px);
                }
                .box.warn-dialog {
                    width: 430px;
                    max-width: calc(100vw - 32px);
                    border: 1.5px solid rgba(245, 158, 11, 0.78);
                    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.82), 0 0 0 1px rgba(245, 158, 11, 0.28);
                    overflow: hidden;
                }
                .warn-head {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 10px;
                    padding: 12px 15px;
                    background: rgba(245, 158, 11, 0.16);
                    border-bottom: 1px solid rgba(245, 158, 11, 0.34);
                }
                .warn-title {
                    font-size: 14px;
                    font-weight: 700;
                    color: #fbbf24;
                    display: flex;
                    align-items: center;
                    gap: 7px;
                }
                .warn-close {
                    border: none;
                    background: transparent;
                    color: var(--th-muted, #a1a1aa);
                    font-size: 18px;
                    line-height: 1;
                    padding: 2px 6px;
                    border-radius: 5px;
                }
                .warn-body {
                    padding: 14px 16px;
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                    font-size: 13px;
                    line-height: 1.45;
                    color: var(--th-text, #f4f4f5);
                }
                .warn-chip {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 10px;
                    padding: 8px 11px;
                    border-radius: var(--th-btn-radius, 7px);
                    border: 1px solid rgba(245, 158, 11, 0.42);
                    background: rgba(245, 158, 11, 0.10);
                    font-size: 12px;
                }
                .warn-chip-label { color: var(--th-muted, #a1a1aa); font-weight: 600; }
                .warn-chip-val { color: #fde68a; font-weight: 700; }
                .warn-question {
                    font-size: 13.5px;
                    font-weight: 700;
                    color: var(--th-text, #ffffff);
                }
                .warn-hint {
                    font-size: 11.5px;
                    color: var(--th-muted, #a1a1aa);
                    line-height: 1.4;
                }
                .warn-foot {
                    display: flex;
                    align-items: center;
                    justify-content: flex-end;
                    gap: 8px;
                    padding: 11px 15px;
                    background: var(--th-surface, rgba(255,255,255,0.03));
                    border-top: 1px solid var(--th-line, rgba(255,255,255,0.12));
                }
                .warn-foot button {
                    min-width: 84px;
                    padding: 7px 14px;
                    font-size: 12.5px;
                    font-weight: 600;
                }
            `;

            const backdrop = document.createElement('div');
            backdrop.className = 'warn-backdrop';
            const card = document.createElement('div');
            card.className = 'box warn-dialog';
            card.setAttribute('role', 'alertdialog');
            card.setAttribute('aria-modal', 'true');
            card.innerHTML =
                '<div class="warn-head">' +
                    '<span class="warn-title">⚠ No Total / Charges Recorded</span>' +
                    '<button type="button" class="warn-close" data-warn-act="cancel" aria-label="Dismiss">&times;</button>' +
                '</div>' +
                '<div class="warn-body">' +
                    '<div class="warn-chip"><span class="warn-chip-label">Parts &amp; charges</span><span class="warn-chip-val">' + escapeHtml(shownVal) + '</span></div>' +
                    '<div>No money amount was detected on this ticket before ' + escapeHtml(actionLabel) + '.</div>' +
                    '<div class="warn-question">Would you like to change it?</div>' +
                    '<div class="warn-hint">Click <strong>Yes</strong> to open <strong>Parts &amp; charges</strong> in the ticket, or <strong>No</strong> to move on with what you already have.</div>' +
                '</div>' +
                '<div class="warn-foot">' +
                    '<button type="button" data-warn-act="no">No</button>' +
                    '<button type="button" data-warn-act="yes" class="primary">Yes</button>' +
                '</div>';

            backdrop.appendChild(card);
            attachShadowCss(wShadow, wCss);
            wShadow.appendChild(backdrop);

            chargeWarnWrapper = wWrap;
            chargeWarnCard = card;
            themedBoxes.add(card);
            applyThemeToBox(card);

            card.querySelector('[data-warn-act="cancel"]').addEventListener('click', closeChargeTotalConfirmModal);
            card.querySelector('[data-warn-act="no"]').addEventListener('click', () => {
                closeChargeTotalConfirmModal();
                if (typeof onProceed === 'function') onProceed();
            });
            card.querySelector('[data-warn-act="yes"]').addEventListener('click', () => {
                closeChargeTotalConfirmModal();
                openCrmPartsAndCharges();
            });

            openPopover(wWrap, true);
            requestAnimationFrame(() => {
                try {
                    const yesBtn = card.querySelector('[data-warn-act="yes"]');
                    if (yesBtn) yesBtn.focus();
                } catch (_) {}
            });
        }

        // --- 9H. Repair Disclaimer Guard & WizzMail Modal
        let lastDisclaimerHintKey = '';
        function refreshPrintDisclaimerHint() {
            if (!hintEl) return;
            const cat = normalizeDisclaimerCategory(unifiedValues.category);
            const list = Array.isArray(unifiedValues.disclaimers) ? unifiedValues.disclaimers : [];
            const needsWarn = needsPrintDisclaimerPrompt(unifiedValues);
            const complicated = isComplicatedRepair(unifiedValues);
            const nextKey = (needsWarn ? '1' : '0') + '|' + (complicated ? '1' : '0') + '|' + list.length + '|' + cat;
            if (nextKey === lastDisclaimerHintKey) return;
            lastDisclaimerHintKey = nextKey;
            hintEl.classList.toggle('warn', needsWarn);
            if (list.length === 0) {
                if (cat === 'Printers & scanners') {
                    hintEl.textContent = '⚠ Printers & scanners: Attach Ink / Toner Supply or Hardware disclaimer before printing.';
                } else if (cat === 'Laptops & desktops') {
                    hintEl.textContent = '⚠ Complicated repair? Attach General, Screen, or Board disclaimers before printing.';
                } else {
                    hintEl.textContent = '⚠ ' + cat + ': Attach category disclaimer before printing.';
                }
            } else if (complicated && needsWarn && cat === 'Laptops & desktops') {
                hintEl.textContent = '⚠ Complicated repair detected — consider adding Screen or Board disclaimer.';
            } else {
                hintEl.textContent = cat + ': Selected disclaimers will print on Customer Copy.';
            }
        }

        function syncDropdownCheckboxesFromValues(pruneToCategory = false) {
            if (typeof fieldsEl._refreshDisclaimerOptions === 'function') {
                fieldsEl._refreshDisclaimerOptions(pruneToCategory);
            } else {
                const list = Array.isArray(unifiedValues.disclaimers) ? unifiedValues.disclaimers : [];
                fieldsEl.querySelectorAll('input[type="checkbox"][data-disclaimer]').forEach((cb) => {
                    cb.checked = list.includes(cb.getAttribute('data-disclaimer'));
                });
                const labelEl = fieldsEl.querySelector('.disclaimer-dropdown-label');
                if (labelEl) {
                    const titles = REPAIR_DISCLAIMERS.filter((d) => list.includes(d.key)).map((d) => d.title);
                    labelEl.textContent = titles.length ? titles.join(', ') : ('Select ' + normalizeDisclaimerCategory(unifiedValues.category) + ' disclaimers...');
                    labelEl.classList.toggle('placeholder', titles.length === 0);
                }
            }
            refreshPrintDisclaimerHint();
        }

        function performActualPrint(data) {
            printedTickets.add(sessionTicketId);
            printTicket(data);
            logRecordsToBridge(data, 'print');
            closeCreatePage();
            showNotice('Printed', 'Ticket ' + sessionTicketId + ' sent to printer & logged to JSON.');
        }

        function openPrintDisclaimerGuard(data) {
            if (!guardEl || !guardListEl || !guardConfirmBtn || !guardSubEl) { performActualPrint(data); return; }
            const activeCat = normalizeDisclaimerCategory(data && data.category);
            const complicated = isComplicatedRepair(data);
            const clues = hasTransferClues(data);
            guardSubEl.textContent = complicated || clues
                ? 'Category: ' + activeCat + ' — verify disclaimers and Transfer status before printing.'
                : 'No disclaimers selected for ' + activeCat + '. Check any that apply below.';

            const updateConfirmText = () => {
                const count = (Array.isArray(unifiedValues.disclaimers) ? unifiedValues.disclaimers : []).length;
                guardConfirmBtn.textContent = count > 0 ? 'Print with ' + count + ' Disclaimer' + (count > 1 ? 's' : '') : 'Print Without Disclaimers';
            };

            let guardShowAll = false;
            const renderGuardOptions = () => {
                guardListEl.innerHTML = '';
                const bar = document.createElement('div');
                bar.className = 'disclaimer-menu-bar';
                const catSpan = document.createElement('span');
                catSpan.className = 'disclaimer-menu-cat';
                catSpan.textContent = guardShowAll ? 'All Categories' : activeCat;
                const toggleBtn = document.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.className = 'disclaimer-menu-all-btn';
                toggleBtn.textContent = guardShowAll ? 'Category Only' : 'Show All';
                toggleBtn.addEventListener('click', () => {
                    guardShowAll = !guardShowAll;
                    renderGuardOptions();
                });
                bar.append(catSpan, toggleBtn);
                guardListEl.appendChild(bar);

                const list = getDisclaimersForCategory(activeCat, guardShowAll);
                list.forEach((disc) => {
                    const label = document.createElement('label');
                    label.className = 'print-guard-opt';
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.checked = (Array.isArray(unifiedValues.disclaimers) ? unifiedValues.disclaimers : []).includes(disc.key);
                    cb.addEventListener('change', () => {
                        const next = new Set(Array.isArray(unifiedValues.disclaimers) ? unifiedValues.disclaimers : []);
                        if (cb.checked) next.add(disc.key); else next.delete(disc.key);
                        unifiedValues.disclaimers = Array.from(next);
                        userEditedKeys.add('disclaimers');
                        syncDropdownCheckboxesFromValues(false);
                        updateConfirmText();
                        flushTicketDraft();
                    });
                    const textWrap = document.createElement('div');
                    const titleText = guardShowAll && disc.categories && disc.categories[0]
                        ? disc.title + ' (' + disc.categories[0] + ')'
                        : disc.title;
                    textWrap.innerHTML = '<div class="print-guard-opt-title">' + escapeHtml(titleText) + '</div><div class="print-guard-opt-desc">' + escapeHtml(disc.description) + '</div>';
                    label.append(cb, textWrap);
                    guardListEl.appendChild(label);
                });
            };
            renderGuardOptions();
            updateConfirmText();
            guardEl.hidden = false;
        }

        if (guardCancelBtn && guardEl) guardCancelBtn.addEventListener('click', () => { guardEl.hidden = true; });
        if (guardConfirmBtn && guardEl) guardConfirmBtn.addEventListener('click', () => { guardEl.hidden = true; performActualPrint(currentData()); });

        renderUnifiedFields(fieldsEl, noteEl, (editedKey) => {
            userEditedKeys.add(editedKey);
            if (editedKey === 'category') {
                syncDropdownCheckboxesFromValues(!userEditedKeys.has('disclaimers'));
            }
            if (['device', 'serial', 'category', 'accessories'].includes(editedKey) && !userEditedKeys.has('equipmentItems')) {
                if (typeof fieldsEl._refreshEquipmentEditor === 'function') fieldsEl._refreshEquipmentEditor();
            }
            if (['toBranch', 'sentToTechnician', 'hideAttBox'].includes(editedKey)) {
                printedTickets.delete(sessionTicketId);
                renderSigBridgeUi();
            }
            refreshSummaryStrip();
            refreshPrintDisclaimerHint();
            if (typeof syncChatMessageUi === 'function') syncChatMessageUi();
            if (typeof fieldsEl._updateTransferStatus === 'function') fieldsEl._updateTransferStatus();
            if (editedKey === 'disclaimers' || editedKey === 'equipmentItems') flushTicketDraft();
            else persistTicketDraft();
            scheduleTicketAutoSync(false);
            scheduleAutoJsonRecord(hasRealSessionId ? 'auto-saved' : 'created', 850);
        });
        rebuildFieldInputMap();
        refreshAutoscaleUi();
        refreshSummaryStrip();
        refreshPrintDisclaimerHint();
        refreshOwnershipBanner(initialDialogEl);
        refreshSyncModeUi();
        refreshCategoryUi();

        let initialBridgePort = DEFAULT_BRIDGE_PORT;
        try {
            const savedPort = String(localStorage.getItem(BRIDGE_PORT_KEY) || '').replace(/[^\d]/g, '');
            if (savedPort) initialBridgePort = savedPort;
        } catch (_) {}
        if (sigPortInput) sigPortInput.value = initialBridgePort;
        syncMyProfileNameFromDom();
        connectToBridge(initialBridgePort);
        scheduleAutoJsonRecord(hasRealSessionId ? 'opened' : 'created', 220);

        const emailModalEl = box.querySelector('.email-form-modal');
        const emailToInput = box.querySelector('[data-email-input="to"]');
        const emailFromInput = box.querySelector('[data-email-input="from"]');
        const emailClientSelect = box.querySelector('[data-email-input="client"]');
        const emailCopyTypeSelect = box.querySelector('[data-email-input="copyType"]');
        const emailSmtpHostInput = box.querySelector('[data-email-input="smtpHost"]');
        const emailSmtpPortSelect = box.querySelector('[data-email-input="smtpPort"]');
        const emailSmtpPassInput = box.querySelector('[data-email-input="smtpPass"]');
        const emailWebmailUrlInput = box.querySelector('[data-email-input="webmailUrl"]');
        const emailSmtpRows = box.querySelectorAll('[data-email-smtp-row]');
        const emailWebRows = box.querySelectorAll('[data-email-web-row]');
        const emailSubjectInput = box.querySelector('[data-email-input="subject"]');
        const emailBodyInput = box.querySelector('[data-email-input="body"]');
        const emailIncludeSummaryEl = box.querySelector('[data-email-include-summary]');
        const emailHintEl = box.querySelector('[data-email-hint]');
        const emailSignerTextEl = box.querySelector('[data-email-signer-text]');
        const emailSaveSignerBtn = box.querySelector('[data-email-act="save-signer"]');
        const emailOpenSignerBtn = box.querySelector('[data-email-act="open-signer"]');
        const emailSendBtn = box.querySelector('[data-email-act="send"]');
        const emailDlPngBtn = box.querySelector('[data-email-act="download-png"]');

        let selectedSendMode = 'wizzmail-smtp';
        let bridgeEmailStatus = {
            configured: false,
            hasPassword: false,
            defaultHost: 'mail.wizztt.com',
            defaultPort: 465,
            defaultUser: '',
            webmailUrl: 'https://mail.wizztt.com:2096/',
            source: 'none',
        };

        function applySignerEmailStatus(st, forceOverwrite) {
            if (!st || !st.ok) return;
            bridgeEmailStatus = st;
            if (emailFromInput && (forceOverwrite || !emailFromInput.value.trim()) && st.defaultUser) {
                emailFromInput.value = st.defaultUser;
            }
            if (emailSmtpHostInput && (forceOverwrite || !emailSmtpHostInput.value.trim()) && st.defaultHost) {
                emailSmtpHostInput.value = st.defaultHost;
            }
            if (emailSmtpPortSelect && st.defaultPort) {
                emailSmtpPortSelect.value = String(st.defaultPort);
            }
            if (emailWebmailUrlInput && (forceOverwrite || !emailWebmailUrlInput.value.trim()) && st.webmailUrl) {
                emailWebmailUrlInput.value = st.webmailUrl;
            }
            if (emailSmtpPassInput) {
                emailSmtpPassInput.placeholder = st.hasPassword
                    ? 'Saved on signer (leave blank)'
                    : 'Enter WizzMail password';
            }
            refreshEmailHint();
        }

        function pullWizzmailFromSigner(forceOverwrite = false) {
            if (!connectedBridgePort) {
                refreshEmailHint();
                return Promise.resolve(null);
            }
            return bridgeHttpWithFallback('GET', '/api/email/status')
                .then((st) => {
                    applySignerEmailStatus(st, forceOverwrite);
                    return st;
                })
                .catch(() => {
                    refreshEmailHint();
                    return null;
                });
        }

        function refreshEmailHint() {
            if (!emailHintEl || !emailClientSelect || !emailSendBtn) return;
            const mode = emailClientSelect.value;
            emailSmtpRows.forEach((el) => { el.hidden = mode !== 'wizzmail-smtp'; });
            emailWebRows.forEach((el) => { el.hidden = mode !== 'wizzmail-web'; });

            if (emailSignerTextEl) {
                if (!connectedBridgePort) {
                    emailSignerTextEl.textContent = 'Signer disconnected (:8787) — start node sign.mjs to pull WizzMail without browser storage.';
                } else if (bridgeEmailStatus.configured) {
                    emailSignerTextEl.textContent = 'Pulled from Signer (:' + connectedBridgePort + ') · ' + (bridgeEmailStatus.defaultUser || 'configured') + ' (not stored in browser)';
                } else {
                    emailSignerTextEl.textContent = 'Signer connected (:' + connectedBridgePort + ') · Enter details & click Save to Signer (or set in Signer Vault).';
                }
            }
            if (emailSaveSignerBtn) {
                emailSaveSignerBtn.disabled = !connectedBridgePort;
            }

            if (mode === 'wizzmail-smtp') {
                const envNote = bridgeEmailStatus.hasPassword
                    ? 'Ready via Signer (:' + (connectedBridgePort || DEFAULT_BRIDGE_PORT) + ') — credentials are stored on your signer PC, not in the browser.'
                    : 'Sends directly from your WizzMail address with the form PNG attached via your running local signer (:' + (connectedBridgePort || DEFAULT_BRIDGE_PORT) + ').';
                emailHintEl.textContent = envNote;
                emailSendBtn.textContent = 'Send via WizzMail';
            } else if (mode === 'wizzmail-web') {
                emailHintEl.textContent = 'Copies the PNG form to your clipboard (plus downloads a backup PNG) and opens your signer WizzMail webmail URL so you can paste directly.';
                emailSendBtn.textContent = 'Copy PNG & Open WizzMail';
            } else if (mode === 'eml') {
                emailHintEl.textContent = 'Downloads a ready-to-send .eml draft with the PNG form already attached — double-click to open in your mail client and click Send.';
                emailSendBtn.textContent = 'Download .eml Draft';
            } else {
                emailHintEl.textContent = 'Copies the PNG form to clipboard, downloads a PNG backup, and opens your default mail app pre-addressed to the customer.';
                emailSendBtn.textContent = 'Copy PNG & Open Mail App';
            }
        }

        function refreshEmailIncludeSummary(dataOverride) {
            if (!emailIncludeSummaryEl) return;
            const d = dataOverride || currentData();
            const copyType = emailCopyTypeSelect ? emailCopyTypeSelect.value : 'customer';
            const selDisclaimers = getSelectedDisclaimers(d);
            const partsCount = sanitizeBuildParts(d.buildParts).filter((p) => p.part.trim() || p.serial.trim() || p.price.trim()).length;
            const sigsCount = d.signatures ? Object.keys(d.signatures).filter((k) => Boolean(d.signatures[k])).length : 0;
            const summaryBits = [
                selDisclaimers.length + ' disclaimer' + (selDisclaimers.length === 1 ? '' : 's') + (selDisclaimers.length ? ' (' + selDisclaimers.map((x) => x.title).join(', ') + ')' : ''),
                partsCount + ' part' + (partsCount === 1 ? '' : 's'),
            ];
            if (copyType === 'full' && sigsCount > 0) {
                summaryBits.push(sigsCount + ' signature' + (sigsCount === 1 ? '' : 's'));
            }
            if (String(d.workDone || '').trim()) {
                summaryBits.push('Work Done included');
            }
            emailIncludeSummaryEl.textContent = 'PNG Attachment (' + (copyType === 'full' ? 'Full Form' : 'Customer Copy') + '): ' + summaryBits.join(' · ');
        }

        function openEmailFormModal() {
            if (!emailModalEl) return;
            const d = currentData();
            flushTicketDraft();
            const draft = buildDefaultEmailDraft(d);

            if (emailToInput) emailToInput.value = String(d.email || '').trim();
            if (emailFromInput) emailFromInput.value = bridgeEmailStatus.defaultUser || '';
            if (emailClientSelect) emailClientSelect.value = selectedSendMode;
            if (emailSmtpHostInput) emailSmtpHostInput.value = bridgeEmailStatus.defaultHost || 'mail.wizztt.com';
            if (emailSmtpPortSelect) emailSmtpPortSelect.value = String(bridgeEmailStatus.defaultPort || 465);
            if (emailSmtpPassInput) emailSmtpPassInput.value = '';
            if (emailWebmailUrlInput) emailWebmailUrlInput.value = bridgeEmailStatus.webmailUrl || 'https://mail.wizztt.com:2096/';
            if (emailCopyTypeSelect) emailCopyTypeSelect.value = ((d.signatures && d.signatures.customer) || d.customerDroppedOffSigned) ? 'full' : 'customer';
            if (emailSubjectInput) emailSubjectInput.value = draft.subject;
            if (emailBodyInput) emailBodyInput.value = draft.body;
            refreshEmailIncludeSummary(d);
            refreshEmailHint();
            emailModalEl.hidden = false;

            pullWizzmailFromSigner(true);
        }

        if (emailClientSelect) {
            emailClientSelect.addEventListener('change', () => {
                selectedSendMode = emailClientSelect.value;
                refreshEmailHint();
            });
        }
        if (emailCopyTypeSelect) {
            emailCopyTypeSelect.addEventListener('change', () => {
                refreshEmailIncludeSummary();
            });
        }
        if (emailToInput) {
            const syncEmailToField = () => {
                const nextEmail = emailToInput.value.trim();
                unifiedValues.email = nextEmail;
                userEditedKeys.add('email');
                applyFieldToDom('email', nextEmail);
                persistTicketDraft();
            };
            emailToInput.addEventListener('input', syncEmailToField);
            emailToInput.addEventListener('change', syncEmailToField);
        }
        if (emailOpenSignerBtn) {
            emailOpenSignerBtn.addEventListener('click', () => {
                const p = connectedBridgePort || DEFAULT_BRIDGE_PORT;
                window.open('http://127.0.0.1:' + p + '/qr', '_blank', 'noopener,noreferrer');
            });
        }
        if (emailSaveSignerBtn) {
            emailSaveSignerBtn.addEventListener('click', async () => {
                if (!connectedBridgePort) {
                    showNotice('Signer Disconnected', 'Start node sign.mjs on :' + DEFAULT_BRIDGE_PORT + ' first.');
                    return;
                }
                emailSaveSignerBtn.disabled = true;
                const prev = emailSaveSignerBtn.textContent;
                emailSaveSignerBtn.textContent = 'Saving...';
                try {
                    const st = await bridgeHttpWithFallback('POST', '/api/email/config', {
                        action: 'save',
                        user: emailFromInput ? emailFromInput.value.trim() : '',
                        host: emailSmtpHostInput ? emailSmtpHostInput.value.trim() : '',
                        port: Number(emailSmtpPortSelect ? emailSmtpPortSelect.value : 465) || 465,
                        webmailUrl: emailWebmailUrlInput ? emailWebmailUrlInput.value.trim() : '',
                        pass: emailSmtpPassInput ? emailSmtpPassInput.value : '',
                    }, 8000);
                    if (emailSmtpPassInput) emailSmtpPassInput.value = '';
                    applySignerEmailStatus(st, true);
                    showNotice('Saved to Signer', 'WizzMail settings saved securely on your local signer (not in browser).');
                } catch (err) {
                    showNotice('Save Failed', String(err && err.message ? err.message : err));
                } finally {
                    emailSaveSignerBtn.disabled = !connectedBridgePort;
                    emailSaveSignerBtn.textContent = prev;
                }
            });
        }
        box.querySelectorAll('[data-email-act="close"]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (emailSmtpPassInput) emailSmtpPassInput.value = '';
                if (emailModalEl) emailModalEl.hidden = true;
            });
        });

        async function renderSelectedEmailPng(d) {
            const copyType = emailCopyTypeSelect ? emailCopyTypeSelect.value : 'customer';
            const presetKey = autoscaleEnabled ? (autoscalePreset || 'autoscale') : 'standard';
            const blob = copyType === 'full'
                ? await buildFormImageBlob(d, presetKey)
                : await buildCustomerCopyBlob(d, presetKey);
            const safeId = String(d.ticketId || 'ticket').replace(/[^\w-]/g, '');
            const suffix = copyType === 'full' ? 'form-signed' : 'customer-copy';
            return { blob, filename: 'ticket-' + safeId + '-' + suffix + '.png' };
        }

        if (emailDlPngBtn) {
            emailDlPngBtn.addEventListener('click', async () => {
                const d = currentData();
                flushTicketDraft();
                emailDlPngBtn.disabled = true;
                try {
                    const { blob, filename } = await renderSelectedEmailPng(d);
                    downloadBlobFile(blob, filename);
                    showNotice('PNG Saved', 'Downloaded ' + filename);
                } catch (err) {
                    showNotice('Export Failed', String(err && err.message ? err.message : err));
                } finally {
                    emailDlPngBtn.disabled = false;
                }
            });
        }

        if (emailSendBtn) {
            emailSendBtn.addEventListener('click', async () => {
                const to = emailToInput ? emailToInput.value.trim() : '';
                const from = emailFromInput ? emailFromInput.value.trim() : '';
                const client = emailClientSelect ? emailClientSelect.value : 'wizzmail-smtp';
                const subject = emailSubjectInput ? emailSubjectInput.value.trim() : '';
                const body = emailBodyInput ? emailBodyInput.value : '';

                if (to) {
                    unifiedValues.email = to;
                    userEditedKeys.add('email');
                    applyFieldToDom('email', to);
                }
                const d = currentData();
                flushTicketDraft();

                emailSendBtn.disabled = true;
                const prevText = emailSendBtn.textContent;
                emailSendBtn.textContent = client === 'wizzmail-smtp' ? 'Sending via WizzMail...' : 'Preparing Form...';
                try {
                    const { blob, filename } = await renderSelectedEmailPng(d);

                    if (client === 'wizzmail-smtp') {
                        if (!to) throw new Error('Enter customer email address first');
                        const smtpHost = (emailSmtpHostInput ? emailSmtpHostInput.value.trim() : '') || bridgeEmailStatus.defaultHost || 'mail.wizztt.com';
                        const smtpPort = Number(emailSmtpPortSelect ? emailSmtpPortSelect.value : bridgeEmailStatus.defaultPort || 465) || 465;
                        const smtpPass = emailSmtpPassInput ? emailSmtpPassInput.value : '';
                        if (!connectedBridgePort) {
                            throw new Error('Bridge not connected on :' + DEFAULT_BRIDGE_PORT + '. Start node sign.mjs (or switch Send Via to WizzMail Webmail / .eml).');
                        }
                        const attachmentBase64 = await blobToBase64Raw(blob);
                        await bridgeHttpWithFallback('POST', '/api/email/send', {
                            to,
                            from: from || bridgeEmailStatus.defaultUser || '',
                            subject,
                            body,
                            attachmentBase64,
                            attachmentFilename: filename,
                            smtpHost,
                            smtpPort,
                            smtpUser: from || bridgeEmailStatus.defaultUser || '',
                            smtpPass,
                        }, 25000);
                        if (emailSmtpPassInput) emailSmtpPassInput.value = '';
                        if (emailModalEl) emailModalEl.hidden = true;
                        logRecordsToBridge(d, 'wizzmail-smtp');
                        showNotice('Sent via WizzMail', 'Emailed ' + filename + ' to ' + to + '.');
                        return;
                    }

                    if (client === 'eml') {
                        const emlBlob = await buildEmlDraftBlob({ from, to, subject, body, attachmentBlob: blob, filename });
                        const emlName = filename.replace(/\.png$/i, '.eml');
                        downloadBlobFile(emlBlob, emlName);
                        if (emailModalEl) emailModalEl.hidden = true;
                        logRecordsToBridge(d, 'email-eml');
                        showNotice('Draft Ready (.eml)', 'Downloaded ' + emlName + ' with form attached. Open it in your mail client to send.');
                        return;
                    }

                    const copied = await copyPngBlobToClipboard(blob);
                    if (!copied || client === 'mailto') {
                        downloadBlobFile(blob, filename);
                    }

                    if (client === 'wizzmail-web') {
                        const rawUrl = (emailWebmailUrlInput ? emailWebmailUrlInput.value.trim() : '') || bridgeEmailStatus.webmailUrl || 'https://mail.wizztt.com:2096/';
                        if (!/^https?:\/\//i.test(rawUrl)) {
                            throw new Error('WizzMail URL must start with https:// or http://');
                        }
                        window.open(rawUrl, '_blank', 'noopener,noreferrer');
                        if (emailModalEl) emailModalEl.hidden = true;
                        logRecordsToBridge(d, 'wizzmail-web');
                        showNotice(
                            copied ? 'Form Copied & WizzMail Opened' : 'PNG Saved & WizzMail Opened',
                            copied
                                ? 'Copied ' + filename + ' to clipboard — compose to ' + (to || 'customer') + ' in WizzMail and press Ctrl+V.'
                                : 'Saved ' + filename + ' — attach it in WizzMail and send to ' + (to || 'customer') + '.'
                        );
                        return;
                    }

                    const composeUrl = 'mailto:' + encodeURIComponent(to) +
                        '?subject=' + encodeURIComponent(subject) +
                        '&body=' + encodeURIComponent(body);
                    const a = document.createElement('a');
                    a.href = composeUrl;
                    a.click();
                    if (emailModalEl) emailModalEl.hidden = true;
                    logRecordsToBridge(d, 'email-mailto');
                    showNotice(
                        copied ? 'Form Copied & Mail App Opened' : 'PNG Downloaded & Mail App Opened',
                        copied
                            ? 'Form image copied to clipboard — press Ctrl+V inside your mail app to attach it.'
                            : 'Saved ' + filename + ' — attach it inside the opened mail draft.'
                    );
                } catch (err) {
                    showNotice('WizzMail Failed', String(err && err.message ? err.message : err));
                } finally {
                    emailSendBtn.disabled = false;
                    emailSendBtn.textContent = prevText;
                }
            });
        }

        const onWindowResize = () => {
            applyWrapperPos(menuPos);
            if (autoscalePopupApi) autoscalePopupApi.reclamp();
        };
        const onWindowKeydown = (e) => {
            if (e.key !== 'Escape') return;
            if (toolsDropdownMenu && !toolsDropdownMenu.hidden) { closeToolsDropdown(); return; }
            if (historyModalEl && !historyModalEl.hidden) { historyModalEl.hidden = true; return; }
            if (chargeWarnWrapper && chargeWarnWrapper.isConnected) { closeChargeTotalConfirmModal(); return; }
            if (emailModalEl && !emailModalEl.hidden) { emailModalEl.hidden = true; return; }
            if (stockCtrl && stockCtrl.isGuardOpen()) { stockCtrl.closeGuard(); return; }
            if (guardEl && !guardEl.hidden) { guardEl.hidden = true; return; }
            if (sigViewerModal && !sigViewerModal.hidden) { sigViewerModal.hidden = true; return; }
            if (autoscaleWrapper && autoscaleWrapper.isConnected) closeAutoscalePopup();
        };
        window.addEventListener('resize', onWindowResize);
        window.addEventListener('keydown', onWindowKeydown);

        // --- 9I. Footer Actions & Session Cleanup
        createSession = {
            box,
            ticketId: sessionTicketId,
            syncNow: (forceReset = false) => syncFromLiveCrm(forceReset),
            setSyncMode: (mode) => applySyncEngineMode(mode),
            refreshNoCustUi,
            cleanup: () => {
                perfDiagnosticsOpen = false;
                try { flushTicketDraft(); } catch (_) {}
                if (draftSaveTimer) { clearTimeout(draftSaveTimer); draftSaveTimer = null; }
                if (autoLogTimer) { clearTimeout(autoLogTimer); autoLogTimer = null; }
                if (activeSendAbort) { try { activeSendAbort.abort(); } catch (_) {} }
                if (stockCtrl) stockCtrl.destroy();
                closeChargeTotalConfirmModal();
                closeAutoscalePopup();
                disconnectBridge();
                document.removeEventListener('input', onLiveCrmEvent, true);
                document.removeEventListener('change', onLiveCrmEvent, true);
                window.removeEventListener('resize', onWindowResize);
                window.removeEventListener('keydown', onWindowKeydown);
                if (liveObserver) liveObserver.disconnect();
                if (liveSyncInterval) clearInterval(liveSyncInterval);
                if (scopedSyncTimer) clearTimeout(scopedSyncTimer);
            },
        };

        wrapper.addEventListener('toggle', (e) => {
            if (e.newState === 'closed' && activeCreatePage === wrapper) closeCreatePage();
        });

        box.querySelector('[data-act="preview"]').addEventListener('click', () => {
            if (isStockMode()) {
                stockCtrl.handlePreview();
                return;
            }
            const d = currentData();
            flushTicketDraft();
            previewTicket(d);
        });
        box.querySelector('[data-act="save-png"]').addEventListener('click', async () => {
            if (isStockMode()) {
                stockCtrl.handleSavePng(autoscaleEnabled ? (autoscalePreset || 'autoscale') : 'standard');
                return;
            }
            const d = currentData();
            flushTicketDraft();
            if (footSavePngBtn) footSavePngBtn.disabled = true;
            try {
                const presetKey = autoscaleEnabled ? (autoscalePreset || 'autoscale') : 'standard';
                const blob = await buildFormImageBlob(d, presetKey);
                const safeId = String(d.ticketId || 'ticket').replace(/[^\w-]/g, '');
                const filename = 'ticket-' + safeId + '-form.png';
                downloadBlobFile(blob, filename);
                logRecordsToBridge(d, 'save-png');
                showNotice('PNG Saved', 'Downloaded ' + filename);
            } catch (err) {
                showNotice('PNG Export Failed', String(err && err.message ? err.message : err));
            } finally {
                if (footSavePngBtn) footSavePngBtn.disabled = false;
            }
        });
        box.querySelector('[data-act="email"]').addEventListener('click', () => {
            if (isStockMode()) {
                stockCtrl.handleExport();
                return;
            }
            flushTicketDraft();
            const proceedEmail = () => openEmailFormModal();
            if (shouldWarnMissingChargeTotal()) {
                openChargeTotalConfirmModal('email', proceedEmail);
                return;
            }
            proceedEmail();
        });
        box.querySelector('[data-act="print"]').addEventListener('click', () => {
            if (isStockMode()) {
                stockCtrl.handlePrint();
                return;
            }
            flushTicketDraft();
            const proceedPrint = () => {
                const data = currentData();
                flushTicketDraft();
                if (needsPrintDisclaimerPrompt(data) || (data.hideAttBox && hasTransferClues(data))) {
                    openPrintDisclaimerGuard(data);
                    return;
                }
                performActualPrint(data);
            };
            if (shouldWarnMissingChargeTotal()) {
                openChargeTotalConfirmModal('print', proceedPrint);
                return;
            }
            proceedPrint();
        });

        attachShadowCss(shadow, createCss);
        shadow.appendChild(box);
        openPopover(wrapper, true);
        activeCreatePage = wrapper;
        requestAnimationFrame(() => applyWrapperPos(menuPos));
    }

    // ============================================================ SECTION 10: Outer CRM Form Watcher & Lifecycle
    let openedForCurrentFormSession = false;
    let boundDialogEl = null;
    let lastOwnershipWarnKey = '';
    let outerPollTimer = null;
    let bodyObs = null;

    function checkOwnershipNotice(dialog) {
        const info = getAssigneeMismatchInfo(dialog);
        if (!info.assigneeName) return;
        if (info.mismatch) {
            const isUnassigned = info.assigneeName.toLowerCase() === 'unassigned';
            const displayOwner = isUnassigned ? 'Unassigned' : info.assigneeName;
            const profileFirst = info.profileFirstName || getFirstName(info.profileName);
            const ticketKey = readTicketId(dialog) || readDialogSubject(dialog) || 'open-ticket';
            const warnKey = ticketKey + '::' + normalizePersonName(displayOwner) + '::' + normalizePersonName(profileFirst);
            if (warnKey !== lastOwnershipWarnKey) {
                lastOwnershipWarnKey = warnKey;
                showNotice(
                    'This ticket belongs to ' + displayOwner,
                    'This ticket belongs to ' + displayOwner + ' — proceed with caution' + (profileFirst ? ' (' + profileFirst + ').' : '.'),
                    { tag: 'ownership', variant: 'warn' }
                );
            }
        } else {
            lastOwnershipWarnKey = '';
            closeNotice('ownership');
        }
    }

    function watchTicketForm() {
        const dialog = getTicketDialog();
        const hasOpenTicketDialog = isDialogOpenFast(dialog);

        // Independent Transfer Form & Build Ticket popouts stay available regardless of Customer Ticket dialogs
        ensureTransferPopout();
        ensureBuildPopout();

        if (!hasOpenTicketDialog) {
            openedForCurrentFormSession = false;
            boundDialogEl = null;
            lastOwnershipWarnKey = '';
            closeNotice('ownership');
            clearDomCache();
            if (activeCreatePage) closeCreatePage();
            return;
        }

        if (syncEngineMode === 'optimized' &&
            openedForCurrentFormSession &&
            activeCreatePage &&
            activeCreatePage.isConnected &&
            dialog === boundDialogEl) {
            return;
        }

        if (!openedForCurrentFormSession || !activeCreatePage || !activeCreatePage.isConnected) {
            openedForCurrentFormSession = true;
            boundDialogEl = dialog;
            showCreatePage(false);
            checkOwnershipNotice(dialog);
            return;
        }

        if (dialog !== boundDialogEl) {
            boundDialogEl = dialog;
            openPopover(activeCreatePage, true);
            if (createSession && typeof createSession.syncNow === 'function') createSession.syncNow(true);
            checkOwnershipNotice(dialog);
            return;
        }

        if (syncEngineMode === 'legacy') {
            if (createSession && typeof createSession.syncNow === 'function') createSession.syncNow(false);
            checkOwnershipNotice(dialog);
        }
    }

    const onGlobalBuildShortcut = (e) => {
        if (!e.altKey || !e.shiftKey) return;
        const k = String(e.key || '').toLowerCase();
        if (k === 'b') {
            e.preventDefault();
            ensureBuildPopout();
            if (buildPopoutSession && typeof buildPopoutSession.toggle === 'function') {
                buildPopoutSession.toggle();
            }
        } else if (k === 't') {
            e.preventDefault();
            ensureTransferPopout();
            if (transferPopoutSession && typeof transferPopoutSession.toggle === 'function') {
                transferPopoutSession.toggle();
            }
        }
    };
    const onStorageSync = (e) => {
        if (!e) return;
        if (e.key === DISABLE_CUSTOMER_COPY_KEY) {
            if (createSession && typeof createSession.refreshNoCustUi === 'function') {
                try { createSession.refreshNoCustUi(); } catch (_) {}
            }
            if (transferPopoutSession && typeof transferPopoutSession.refreshNoCustToggle === 'function') {
                try { transferPopoutSession.refreshNoCustToggle(); } catch (_) {}
            }
        }
        if (e.key === TRANSFER_STANDALONE_DRAFT_KEY && transferPopoutSession && typeof transferPopoutSession.refreshFromStorage === 'function') {
            transferPopoutSession.refreshFromStorage();
        }
        if (e.key !== BUILD_QUEUE_KEY && e.key !== BUILD_DRAFT_KEY) return;
        notifyStockControllers(null);
    };
    window.addEventListener('keydown', onGlobalBuildShortcut);
    window.addEventListener('storage', onStorageSync);

    let watchScheduled = false;
    function scheduleWatch() {
        if (watchScheduled) return;
        watchScheduled = true;
        queueMicrotask(() => {
            watchScheduled = false;
            watchTicketForm();
        });
    }

    function restartOuterWatcher() {
        if (outerPollTimer) { clearInterval(outerPollTimer); outerPollTimer = null; }
        outerPollTimer = setInterval(watchTicketForm, syncEngineMode === 'optimized' ? 3500 : 250);
    }

    const onNavRefresh = () => {
        maybeAutoShowChangelog();
        syncAssignedStoreFromDom();
        ensureTransferPopout();
        ensureBuildPopout();
        watchTicketForm();
        setTimeout(() => { syncAssignedStoreFromDom(); ensureTransferPopout(); ensureBuildPopout(); watchTicketForm(); }, 80);
    };
    const onPopOrHash = () => setTimeout(onNavRefresh, 50);
    const onDocChange = (e) => {
        if (e && e.target && e.target.closest && e.target.closest('#tm-create-wrapper, #tm-transfer-wrapper, #tm-build-wrapper, #tm-autoscale-wrapper, #tm-notice-wrapper, #tm-changelog-wrapper, #tm-barcode-scan-wrapper, #tm-barcode-gen-wrapper, #tm-charge-warn-wrapper, #tm-theme-editor, #tm-theme-ui, #tm-command-palette')) return;
        watchTicketForm();
    };
    let clickWatchTimer = null;
    const onDocClick = (e) => {
        if (e && e.target && e.target.closest && e.target.closest('#tm-create-wrapper, #tm-transfer-wrapper, #tm-build-wrapper, #tm-autoscale-wrapper, #tm-notice-wrapper, #tm-changelog-wrapper, #tm-barcode-scan-wrapper, #tm-barcode-gen-wrapper, #tm-charge-warn-wrapper, #tm-theme-editor, #tm-theme-ui, #tm-command-palette')) return;
        if (clickWatchTimer) clearTimeout(clickWatchTimer);
        clickWatchTimer = setTimeout(() => {
            clickWatchTimer = null;
            watchTicketForm();
        }, 100);
    };

    restartOuterWatcher();
    window.addEventListener('popstate', onPopOrHash);
    window.addEventListener('hashchange', onPopOrHash);
    window.addEventListener('pageshow', onNavRefresh);
    window.addEventListener('load', onNavRefresh, { once: true });
    document.addEventListener('turbo:load', onNavRefresh);
    document.addEventListener('turbo:render', onNavRefresh);
    document.addEventListener('astro:page-load', onNavRefresh);
    document.addEventListener('htmx:afterSettle', onNavRefresh);
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
        try { window.navigation.addEventListener('navigatesuccess', onNavRefresh); } catch (_) {}
    }
    document.addEventListener('change', onDocChange, true);
    document.addEventListener('click', onDocClick, true);

    const startBodyWatcher = () => {
        const rootTarget = document.documentElement || document.body;
        if (!rootTarget || typeof MutationObserver !== 'function') return;
        if (document.body) {
            ensureTransferPopout();
            ensureBuildPopout();
        }
        bodyObs = new MutationObserver((mutations) => {
            const buildMissing = Boolean(
                document.body &&
                (!buildPopoutWrapper || !buildPopoutWrapper.isConnected || buildPopoutWrapper.parentElement !== document.body || !buildPopoutWrapper.shadowRoot)
            );
            const transferMissing = Boolean(
                document.body &&
                (!transferPopoutWrapper || !transferPopoutWrapper.isConnected || transferPopoutWrapper.parentElement !== document.body || !transferPopoutWrapper.shadowRoot)
            );
            if (buildMissing || transferMissing) {
                scheduleWatch();
                return;
            }
            if (syncEngineMode === 'optimized') {
                let relevant = false;
                for (const m of mutations) {
                    if (isQolAvatarNode(m.target)) continue;
                    if (m.target && m.target.closest && m.target.closest('#tm-create-wrapper, #tm-transfer-wrapper, #tm-build-wrapper, #tm-autoscale-wrapper, #tm-notice-wrapper, #tm-changelog-wrapper, #tm-barcode-scan-wrapper, #tm-barcode-gen-wrapper, #tm-charge-warn-wrapper, #tm-theme-editor, #tm-theme-ui, #tm-command-palette')) continue;
                    if (m.target === document.documentElement) { relevant = true; break; }
                    if (m.type === 'attributes' && m.target && m.target.tagName === 'DIALOG') { relevant = true; break; }
                    if (m.type === 'childList') {
                        for (const n of m.addedNodes) {
                            if (n.nodeType === 1 && !isQolAvatarNode(n) && (!n.id || !n.id.startsWith('tm-')) && (n.tagName === 'DIALOG' || n.tagName === 'BODY' || (n.querySelector && n.querySelector('dialog')))) { relevant = true; break; }
                        }
                        if (relevant) break;
                        for (const n of m.removedNodes) {
                            if (n.nodeType === 1 && (n.tagName === 'DIALOG' || n.tagName === 'BODY' || n.id === 'tm-build-wrapper' || n.id === 'tm-transfer-wrapper')) { relevant = true; break; }
                        }
                        if (relevant) break;
                    }
                }
                if (!relevant) return;
            }
            scheduleWatch();
        });
        bodyObs.observe(rootTarget, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['open', 'style', 'class', 'data-ticket-id', 'selected'],
        });
    };

    if (document.documentElement) startBodyWatcher();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { onNavRefresh(); fetchLogoDataUrl(); }, { once: true });
    } else if (document.body) {
        onNavRefresh();
        fetchLogoDataUrl();
    }

    window.__WIZZ_SET_SYNC_MODE__ = (mode) => {
        if (createSession && typeof createSession.setSyncMode === 'function') {
            createSession.setSyncMode(mode);
        } else {
            syncEngineMode = mode === 'legacy' ? 'legacy' : 'optimized';
            try { localStorage.setItem(SYNC_MODE_KEY, syncEngineMode); } catch (_) {}
            resetPerfMetrics(syncEngineMode);
            restartOuterWatcher();
        }
    };

    window.__WIZZ_HELPER_DESTROY__ = () => {
        closeCreatePage();
        closeTransferPopout();
        closeBuildPopout();
        closeNotice();
        closeUpdateChangelog(false);
        ['tm-create-wrapper', 'tm-transfer-wrapper', 'tm-build-wrapper', 'tm-autoscale-wrapper', 'tm-notice-wrapper', 'tm-changelog-wrapper'].forEach((id) => {
            document.querySelectorAll('#' + id).forEach((el) => { try { el.remove(); } catch (_) {} });
        });
        if (outerPollTimer) clearInterval(outerPollTimer);
        if (clickWatchTimer) clearTimeout(clickWatchTimer);
        if (themeDebounceTimer) clearTimeout(themeDebounceTimer);
        if (themeSyncRaf) cancelAnimationFrame(themeSyncRaf);
        if (bodyObs) bodyObs.disconnect();
        if (themeObserver) themeObserver.disconnect();
        window.removeEventListener('keydown', onGlobalBuildShortcut);
        window.removeEventListener('storage', onStorageSync);
        window.removeEventListener('popstate', onPopOrHash);
        window.removeEventListener('hashchange', onPopOrHash);
        window.removeEventListener('pageshow', onNavRefresh);
        window.removeEventListener('load', onNavRefresh);
        document.removeEventListener('turbo:load', onNavRefresh);
        document.removeEventListener('turbo:render', onNavRefresh);
        document.removeEventListener('astro:page-load', onNavRefresh);
        document.removeEventListener('htmx:afterSettle', onNavRefresh);
        if (window.navigation && typeof window.navigation.removeEventListener === 'function') {
            try { window.navigation.removeEventListener('navigatesuccess', onNavRefresh); } catch (_) {}
        }
        document.removeEventListener('change', onDocChange, true);
        document.removeEventListener('click', onDocClick, true);
    };
})();
