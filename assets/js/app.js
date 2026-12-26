/* ============================================================
   LA FÁBRICA · PEDIDOS Y GESTIÓN
   App estática (sin build) conectada a Supabase.
   ============================================================ */
(function () {
    'use strict';

    /* ==================== CONFIG ==================== */
    const CONFIG = Object.assign({
        SUPABASE_URL: '',
        SUPABASE_PUBLISHABLE_KEY: '',
        WHATSAPP_NUMBER: '5493816062471',
        IMG_BASE: 'assets/img/'
    }, window.LF_CONFIG || {});
    // Mismo puente de impresión térmica utilizado por la página original.
    const THERMAL_PRINT_API = 'https://script.google.com/macros/s/AKfycbzGB3lp8TNXR6PSYMMW75XvoFtqhZVFG_gw2QPzXR2mlw3R_X0w2-fhtBKYCAIcNjmCiw/exec';

    /* ==================== UTILIDADES ==================== */
    const $ = id => document.getElementById(id);
    const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    const round3 = n => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
    const nfMoney = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
    const money = n => nfMoney.format(round2(Number(n) || 0));
    const fmtQty = n => round3(Number(n) || 0).toLocaleString('es-AR', { maximumFractionDigits: 3 });
    const pad2 = n => String(n).padStart(2, '0');
    const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
    const addDaysISO = (iso, days) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
    const dateFmt = v => { if (!v) return 'Sin fecha'; const a = String(v).slice(0, 10).split('-'); return a.length === 3 ? `${a[2]}/${a[1]}/${a[0]}` : String(v); };
    const dateLong = iso => { const d = new Date(iso + 'T12:00:00'); const s = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
    const dateTimeFmt = v => { if (!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };
    const byName = (a, b) => String(a || '').localeCompare(String(b || ''), 'es');
    const errText = e => (e && e.message) ? e.message : String(e || 'Error inesperado');

    // Importes escritos en formato argentino: "4.900" -> 4900, "4.900,50" -> 4900.5
    const wpMoney = t => {
        const s = String(t == null ? '' : t).trim().replace(/[^\d.,]/g, '');
        if (!s) return NaN;
        return Number(s.replace(/\./g, '').replace(',', '.'));
    };
    const wpQty = t => Number(String(t == null ? '' : t).replace(',', '.'));

    /* ==================== CONSTANTES ==================== */
    const FLAVOR_ORDER = ['Natural', 'Orégano', 'Ají', 'Chimichurri', 'Provenzal', 'Albahaca', 'Pesto', 'Locoto', 'Pimienta negra', 'Venezolano'];
    const CATEGORY_FALLBACK = 'Otros';
    const STATUS = {
        pendiente: { label: 'Pendiente', cls: 'warn' },
        confirmado: { label: 'Confirmado', cls: 'info' },
        en_preparacion: { label: 'En preparación', cls: 'info' },
        listo: { label: 'Listo', cls: 'good' },
        entregado: { label: 'Entregado', cls: 'good' },
        cancelado: { label: 'Cancelado', cls: 'bad' }
    };
    const STATUS_KEYS = Object.keys(STATUS);
    const FINAL_STATUS = ['entregado', 'cancelado'];

    // Producción (misma lógica que la calculadora de siempre)
    const POR_TACHO = 15, CHICOS_POR_GRANDE = 2, CHICOS_POR_BARRA = 10, CHICOS_POR_MEDIANO = 1;
    const SABORES = ['Naturales', 'Orégano', 'Ají', 'Chimi', 'Provenzal', 'Albahaca', 'Pesto', 'Locoto', 'Pimienta'];
    const SABORES_BARRAS = [...SABORES, 'Venezolano'];
    const SABORES_GRANDES = ['Naturales', 'Orégano', 'Ají', 'Provenzal', 'Chimi', 'Albahaca', 'Pimienta', 'Pesto'];
    // Cómo se guardan en Supabase los sabores de la calculadora (para comparar con pedidos).
    const PROD_FLAVOR_DB = { 'Naturales': 'Natural', 'Chimi': 'Chimichurri', 'Pimienta': 'Pimienta negra' };
    const PROD_FLAVOR_LABEL = { 'Natural': 'Naturales', 'Chimichurri': 'Chimi', 'Pimienta negra': 'Pimienta' };
    const PROD_ROLES = {
        chicos: { product: 'Criollitos', unit: 'unidades' },
        medianos: { product: 'Criollos medianos', unit: 'unidades' },
        grandes: { product: 'Queso Criollo Grande', unit: 'unidades' },
        barras: { product: 'Queso criollo en barra', unit: 'unidades' }
    };

    /* ==================== ESTADO ==================== */
    const state = {
        session: null,
        user: null,
        profile: null,
        isAdmin: false,
        dataReady: false,
        activeView: 'pedidos',

        categories: [],
        products: [],
        flavors: [],

        customers: [],
        dairies: [],

        // Carrito: líneas {key, product_id, product_name, flavor, category, unit, qty, unit_price, base_price, image, libre}
        cart: [],
        libreSeq: 0,
        editingOrder: null,
        lastSaved: null,
        flavorBaseId: null,

        posSearch: '',
        selectedCategories: new Set(),

        orders: [],
        ordersLoaded: false,
        ordersStatus: 'todos',

        customersFilter: 'active',

        catalogFilter: 'active',

        customersData: [],

        prod: {
            tachos: 0,
            sabores: SABORES.map(() => 0),
            medianos: SABORES.map(() => 0),
            grandes: SABORES_GRANDES.map(() => 0),
            barras: SABORES_BARRAS.map(() => 0)
        },
        prodDate: todayISO(),
        prodDay: null,
        prodItems: [],
        extraFlavor: '',
        extraUnit: 'unidades',

        milkDairies: [],
        milkEntries: [],
        lastPaste: null,

        emailConfig: null,
        emailLogs: []
    };

    /* ==================== SUPABASE ==================== */
    let db = null;
    try {
        if (!window.supabase || typeof window.supabase.createClient !== 'function') {
            throw new Error('No se cargó la librería de Supabase.');
        }
        db = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_PUBLISHABLE_KEY, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        });
    } catch (e) {
        console.error(e);
    }

    /* ==================== UI: pantallas, hojas, toast ==================== */
    function showScreen(name) {
        $('boot').classList.add('hidden');
        $('loginScreen').classList.toggle('hidden', name !== 'login');
        $('noAccessScreen').classList.toggle('hidden', name !== 'noaccess');
        $('app').classList.toggle('hidden', name !== 'app');
    }

    function maybeUnlockScroll() {
        if (!document.querySelector('.sheet.open') && !$('cartDrawer').classList.contains('open')) {
            document.body.style.overflow = '';
        }
    }

    function openSheet(id) {
        $$('.sheet.open').forEach(s => s.classList.remove('open'));
        const sh = $(id);
        if (!sh) return;
        sh.classList.add('open');
        $('sheetBackdrop').classList.add('open');
        document.body.style.overflow = 'hidden';
    }

    function closeSheets() {
        $$('.sheet.open').forEach(s => s.classList.remove('open'));
        $('sheetBackdrop').classList.remove('open');
        maybeUnlockScroll();
    }

    function openCart() {
        $('cartDrawer').classList.add('open');
        $('cartBackdrop').classList.add('open');
        document.body.style.overflow = 'hidden';
        renderCart();
    }

    function closeCart() {
        $('cartDrawer').classList.remove('open');
        $('cartBackdrop').classList.remove('open');
        maybeUnlockScroll();
    }

    let toastTimer = null;
    function toast(msg, type, ms) {
        const t = $('toast');
        if (!t) return;
        t.textContent = msg;
        t.className = 'toast show' + (type ? ' ' + type : '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { t.className = 'toast' + (type ? ' ' + type : ''); }, ms || 3000);
    }
    function toastError(err) { toast(errText(err), 'err', 4500); }

    function setLoginMsg(text, isError) {
        const el = $('loginMsg');
        el.textContent = text || '';
        el.classList.toggle('error', !!isError);
    }

    /* ==================== AUTENTICACIÓN ==================== */
    function resetAuthState() {
        state.session = null;
        state.user = null;
        state.profile = null;
        state.isAdmin = false;
        state.dataReady = false;
        state.emailConfig = null;
        state.emailLogs = [];
        if (typeof clearTimeout === 'function' && typeof emailPollTimer !== 'undefined') clearTimeout(emailPollTimer);
    }

    function showLoginErrorFromUrl() {
        const hash = window.location.hash || '';
        const search = window.location.search || '';
        let params = new URLSearchParams(hash.replace(/^#/, ''));
        if (!params.get('error') && !params.get('error_description')) params = new URLSearchParams(search);
        const desc = params.get('error_description') || params.get('error');
        if (desc) {
            setLoginMsg('No se pudo iniciar sesión: ' + String(desc).replace(/\+/g, ' '), true);
            try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch (_) { }
        }
    }

    async function handleSessionInner(session) {
        if (!session || !session.user) {
            resetAuthState();
            showScreen('login');
            return;
        }
        state.session = session;
        state.user = session.user;

        const { data, error } = await db.from('profiles').select('role').eq('user_id', session.user.id).maybeSingle();
        if (error) {
            console.error(error);
            setLoginMsg('No pudimos verificar tu acceso: ' + errText(error), true);
            showScreen('login');
            return;
        }
        if (data && (data.role === 'admin' || data.role === 'familia')) {
            state.profile = data;
            state.isAdmin = data.role === 'admin';
            setLoginMsg('');
            showScreen('app');
            applyRoleUI();
            if (!state.dataReady) {
                state.dataReady = true;
                try { await initAppData(); }
                catch (e) { console.error(e); toastError(e); }
            }
            return;
        }

        state.profile = null;
        state.isAdmin = false;
        state.dataReady = false;
        $('noAccessText').textContent = `Ingresaste como ${session.user.email || 'tu correo'}. Todavía no tenés un permiso asignado. Pedile al administrador que te habilite como Familia.`;
        showScreen('noaccess');
    }

    let authInFlight = null;
    function handleSession(session) {
        if (!db) { showScreen('login'); setLoginMsg('Falta configurar Supabase.', true); return Promise.resolve(); }
        if (!session || !session.user) {
            resetAuthState();
            showScreen('login');
            return Promise.resolve();
        }
        // Mismo usuario ya adentro: solo refrescamos la sesión.
        if (state.user && state.user.id === session.user.id && state.profile) {
            state.session = session;
            return Promise.resolve();
        }
        // Si ya hay una verificación en curso para este usuario, la reutilizamos.
        if (authInFlight && authInFlight.userId === session.user.id) return authInFlight.promise;
        const promise = handleSessionInner(session).finally(() => {
            if (authInFlight && authInFlight.promise === promise) authInFlight = null;
        });
        authInFlight = { userId: session.user.id, promise };
        return promise;
    }

    function applyRoleUI() {
        const role = state.isAdmin ? 'ADMIN' : 'FAMILIA';
        $('roleBadge').textContent = role;
        $('roleBadge').classList.toggle('familia', !state.isAdmin);
        $('userEmail').textContent = state.user && state.user.email ? state.user.email : '';
        $$('.admin-only').forEach(el => el.classList.toggle('hidden', !state.isAdmin));
        if (!state.isAdmin && ['catalogo', 'admin'].includes(state.activeView)) {
            switchView('pedidos');
        }
    }

    async function sendMagicLink(email) {
        const redirectTo = window.location.origin + window.location.pathname;
        return db.auth.signInWithOtp({
            email,
            options: { emailRedirectTo: redirectTo, shouldCreateUser: true }
        });
    }

    function handleLoginSubmit(e) {
        e.preventDefault();
        if (state.loginBusy) return;
        const email = $('loginEmail').value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            setLoginMsg('Escribí un correo electrónico válido.', true);
            $('loginEmail').focus();
            return;
        }
        state.loginBusy = true;
        const btn = $('btnSendLink');
        btn.disabled = true;
        btn.textContent = 'Enviando…';
        setLoginMsg('');
        sendMagicLink(email).then(({ error }) => {
            if (error) {
                setLoginMsg('No se pudo enviar el enlace: ' + errText(error), true);
            } else {
                setLoginMsg(`Te enviamos un enlace de acceso a ${email}. Abrilo desde este dispositivo (revisá también spam).`);
                $('loginEmail').value = '';
            }
        }).catch(err => setLoginMsg('No se pudo enviar el enlace: ' + errText(err), true)).finally(() => {
            state.loginBusy = false;
            btn.disabled = false;
            btn.textContent = 'Enviar enlace de acceso';
        });
    }

    async function initAuth() {
        showLoginErrorFromUrl();
        if (!db) {
            $('boot').classList.add('hidden');
            showScreen('login');
            setLoginMsg('No se pudo cargar la conexión con Supabase. Revisá tu conexión a internet y recargá la página.', true);
            return;
        }

        db.auth.onAuthStateChange((event, session) => {
            // Fuera del callback para poder consultar la base sin trabas.
            setTimeout(async () => {
                if (event === 'SIGNED_OUT') {
                    resetAuthState();
                    closeCart();
                    closeSheets();
                    showScreen('login');
                    return;
                }
                if (session && session.user) {
                    try { await handleSession(session); } catch (e) { console.error(e); toastError(e); }
                }
            }, 0);
        });

        try {
            const { data } = await db.auth.getSession();
            await handleSession(data && data.session ? data.session : null);
        } catch (e) {
            console.error(e);
            showScreen('login');
            setLoginMsg('No se pudo iniciar la app: ' + errText(e), true);
        }
    }

    async function logout() {
        try {
            await db.auth.signOut();
        } catch (e) { console.error(e); }
        resetAuthState();
        closeCart();
        closeSheets();
        showScreen('login');
        setLoginMsg('');
    }

    /* ==================== NAVEGACIÓN ==================== */
    const VIEWS = ['pedidos', 'guardados', 'produccion', 'clientes', 'historial', 'catalogo', 'leche', 'admin'];

    function switchView(view) {
        if (!VIEWS.includes(view)) view = 'pedidos';
        if (!state.isAdmin && ['catalogo', 'admin'].includes(view)) view = 'pedidos';
        state.activeView = view;
        VIEWS.forEach(v => {
            const sec = $('view-' + v);
            if (sec) sec.classList.toggle('hidden', v !== view);
        });
        $$('#mainNav .tab').forEach(t => t.classList.toggle('active', t.dataset.view === view));
        window.scrollTo({ top: 0 });

        // Al entrar a cada sección refrescamos lo necesario.
        if (view === 'guardados') loadOrders().catch(toastError);
        else if (view === 'produccion') {
            if (!$('prodDate').value) $('prodDate').value = todayISO();
            state.prodDate = $('prodDate').value;
            loadProductionDay(state.prodDate).catch(toastError);
            populateExtraProductSelect();
        }
        else if (view === 'clientes') loadCustomers().then(renderCustomers).catch(toastError);
        else if (view === 'historial') { prepareHistory(); loadProductionPrintHistory().catch(toastError); loadOrderPrintHistory().catch(toastError); }
        else if (view === 'catalogo') loadCatalog().then(() => { renderCatalog(); }).catch(toastError);
        else if (view === 'leche') initMilkView().catch(toastError);
        else if (view === 'admin') {
            loadUsers().catch(toastError);
            loadEmailAdmin();
        }
    }


    /* ==================== CATÁLOGO, CLIENTES, TAMBOS ==================== */
    function productById(id) { return state.products.find(p => p.id === id) || null; }
    function customerById(id) { return state.customers.find(c => c.id === id) || null; }
    function flavorIndex(name) {
        if (!name) return 99;
        const i = FLAVOR_ORDER.indexOf(name);
        return i === -1 ? 50 : i;
    }
    function activeFlavors() {
        return state.flavors
            .filter(f => f.active)
            .slice()
            .sort((a, b) => (flavorIndex(a.name) - flavorIndex(b.name)) || byName(a.name, b.name));
    }
    function activeCategories() {
        return state.categories
            .filter(c => c.active)
            .slice()
            .sort((a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0)) || byName(a.name, b.name));
    }
    function isKiloProduct(p) { return !!p && String(p.unit || '').toLowerCase() === 'kg'; }
    function defaultFlavor(p) { return p && p.has_flavors ? 'Natural' : null; }

    async function loadCatalog() {
        const [cats, prods, flavs] = await Promise.all([
            db.from('categories').select('id,name,sort,active'),
            db.from('products').select('id,name,price,unit,has_flavors,active,image,category_id,categories(id,name,sort,active)'),
            db.from('flavors').select('id,name,active')
        ]);
        if (cats.error) throw cats.error;
        if (prods.error) throw prods.error;
        if (flavs.error) throw flavs.error;

        state.categories = (cats.data || []).slice().sort((a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0)) || byName(a.name, b.name));
        state.flavors = (flavs.data || []).slice().sort((a, b) => (flavorIndex(a.name) - flavorIndex(b.name)) || byName(a.name, b.name));
        state.products = (prods.data || []).map(p => {
            const c = Array.isArray(p.categories) ? p.categories[0] : p.categories;
            return {
                id: p.id,
                name: p.name,
                price: p.price == null ? null : Number(p.price),
                unit: p.unit || 'unidad',
                has_flavors: !!p.has_flavors,
                active: p.active !== false,
                image: p.image || null,
                category_id: p.category_id,
                category: c ? c.name : CATEGORY_FALLBACK,
                category_sort: c ? (Number(c.sort) || 0) : 98,
                category_active: c ? c.active !== false : false
            };
        }).sort((a, b) => (a.category_sort - b.category_sort) || byName(a.name, b.name));
        // El buscador de productos pegados se arma de nuevo con el catálogo actualizado.
        catalogMatcher = null;
    }

    async function loadCustomers() {
        const { data, error } = await db.from('customers')
            .select('id,name,phone,address,notes,active,created_at')
            .order('name', { ascending: true });
        if (error) throw error;
        state.customers = data || [];
        renderCustomersDatalist();
    }

    function renderCustomersDatalist() {
        const dl = $('customersDatalist');
        if (!dl) return;
        dl.innerHTML = state.customers
            .filter(c => c.active !== false)
            .map(c => `<option value="${esc(c.name)}"></option>`).join('');
    }

    async function loadDairies() {
        const { data, error } = await db.from('dairies').select('id,name,active').order('name', { ascending: true });
        if (error) throw error;
        state.milkDairies = (data || []).filter(d => d.active !== false);
        return state.milkDairies;
    }

    async function initAppData() {
        await Promise.all([loadCatalog(), loadCustomers(), loadDairies()]);
        // Fechas por defecto.
        if (!$('milkDate').value) $('milkDate').value = todayISO();
        if (!$('milkFilterDate').value) $('milkFilterDate').value = todayISO();
        if (!$('prodDate').value) $('prodDate').value = todayISO();
        state.prodDate = $('prodDate').value;
        if (!$('historyFrom').value) $('historyFrom').value = addDaysISO(todayISO(), -30);
        if (!$('historyTo').value) $('historyTo').value = todayISO();
        if (!$('milkDate').value) $('milkDate').value = todayISO();

        initProductionUI();
        renderPOS();
        renderCart();
        updatePosSummary();
        syncCartCustomerUI();
        populateExtraProductSelect();
        renderCustomersDatalist();
        // La producción de hoy se carga al entrar a la pestaña; si ya está visible, la traemos.
        if (state.activeView === 'produccion') await loadProductionDay(state.prodDate);
    }

    /* ==================== CARRITO ==================== */
    function lineKey(pid, flavor) { return pid + '|' + (flavor || ''); }
    function isKiloLine(l) { return l.unit === 'kg'; }
    function findLine(key) { return state.cart.find(l => l.key === key) || null; }

    function makeProductLine(p, flavor, qty, unitPrice) {
        const fl = p.has_flavors ? (flavor || null) : null;
        return {
            key: lineKey(p.id, fl),
            product_id: p.id,
            product_name: p.name,
            flavor: fl,
            category: p.category || CATEGORY_FALLBACK,
            unit: isKiloProduct(p) ? 'kg' : 'unidad',
            qty: isKiloProduct(p) ? round3(qty) : Math.round(qty),
            unit_price: unitPrice != null ? Number(unitPrice) : (p.price != null ? Number(p.price) : 0),
            base_price: p.price != null ? Number(p.price) : null,
            image: p.image || null,
            libre: false
        };
    }

    function makeFreeLine(o) {
        const n = ++state.libreSeq;
        const qty = round3(o.qty);
        return {
            key: 'libre:' + n,
            product_id: null,
            product_name: o.product_name || 'Producto',
            flavor: o.flavor || null,
            category: o.category || CATEGORY_FALLBACK,
            unit: o.unit === 'kg' ? 'kg' : 'unidad',
            qty: o.unit === 'kg' ? qty : Math.round(qty),
            unit_price: Number(o.unit_price) || 0,
            base_price: null,
            image: null,
            libre: true
        };
    }

    function setProductQty(pid, flavor, qty) {
        const p = productById(pid);
        if (!p) return;
        if (p.price == null) { toast('Falta configurar el precio de ' + p.name, 'err'); return; }
        const fl = p.has_flavors ? (flavor || null) : null;
        const key = lineKey(pid, fl);
        const existing = findLine(key);
        let q = isKiloProduct(p) ? round3(qty) : Math.round(qty);
        if (!(q > 0)) {
            if (existing) state.cart = state.cart.filter(l => l.key !== key);
        } else if (existing) {
            existing.qty = q;
        } else {
            state.cart.push(makeProductLine(p, fl, q, p.price));
        }
        afterCartChange();
    }

    function incProductQty(pid, flavor, delta) {
        const p = productById(pid);
        if (!p) return;
        const fl = p.has_flavors ? (flavor || null) : null;
        const existing = findLine(lineKey(pid, fl));
        const base = existing ? existing.qty : 0;
        if (base === 0 && p.price == null) { toast('Falta configurar el precio de ' + p.name, 'err'); return; }
        setProductQty(pid, fl, base + delta);
    }

    function lineQty(pid, flavor) {
        const l = findLine(lineKey(pid, flavor));
        return l ? l.qty : 0;
    }
    function productFlavorQty(pid) {
        return round3(state.cart.filter(l => l.product_id === pid).reduce((s, l) => s + Number(l.qty || 0), 0));
    }
    function lineSubtotal(l) { return round2(Number(l.qty || 0) * Number(l.unit_price || 0)); }
    function cartTotal() { return round2(state.cart.reduce((s, l) => s + lineSubtotal(l), 0)); }
    function cartCount() {
        return state.cart.reduce((s, l) => s + (isKiloLine(l) ? 1 : (Number(l.qty) || 0)), 0);
    }
    function lineFullName(l) { return l.product_name + (l.flavor ? ' - ' + l.flavor : ''); }
    function lineQtyTxt(l) { return isKiloLine(l) ? fmtQty(l.qty) + ' kg' : 'x' + fmtQty(l.qty); }

    function incLine(key, delta) {
        const l = findLine(key);
        if (!l) return;
        const q = round3(Number(l.qty || 0) + Number(delta));
        if (!(q > 0)) {
            removeLine(key);
            return;
        }
        l.qty = isKiloLine(l) ? q : Math.round(q);
        afterCartChange();
    }

    function setLineQty(key, raw) {
        const l = findLine(key);
        if (!l) return;
        const kg = isKiloLine(l);
        let n = kg ? parseFloat(String(raw).replace(',', '.')) : parseInt(String(raw).replace(/[^0-9]/g, ''), 10);
        if (!isFinite(n) || n <= 0) { removeLine(key); return; }
        l.qty = kg ? round3(n) : Math.round(n);
        afterCartChange();
    }

    function setLinePrice(key, raw) {
        const l = findLine(key);
        if (!l) return;
        const n = wpMoney(raw);
        if (!isFinite(n) || n < 0) { renderCart(); return; }
        l.unit_price = n;
        afterCartChange();
    }

    function removeLine(key) {
        state.cart = state.cart.filter(l => l.key !== key);
        if (state.editingOrder && !state.cart.length) { /* el pedido puede quedar vacío mientras se edita */ }
        afterCartChange();
    }

    function afterCartChange() {
        updatePosSummary();
        if (state.activeView === 'pedidos') renderPOS();
        renderCart();
        if ($('flavorsSheet').classList.contains('open')) renderFlavors();
    }

    function clearCart() {
        state.cart = [];
        state.libreSeq = 0;
        afterCartChange();
    }

    /* ==================== POS ==================== */
    function updatePosSummary() {
        const total = cartTotal();
        const count = cartCount();
        const cc = $('cartCount');
        if (cc) cc.textContent = fmtQty(count);
        const bt = $('bottomTotal');
        if (bt) bt.textContent = money(total);
        const bi = $('bottomItems');
        if (bi) bi.textContent = `${fmtQty(count)} producto${count === 1 ? '' : 's'}`;
        const dt = $('drawerTotal');
        if (dt) dt.textContent = money(total);
    }

    function qtyControlsHTML(pid, flavor, qty, kg) {
        const f = esc(flavor || '');
        if (kg) {
            return `
                <button class="qty-btn" type="button" data-qact="dec" data-pid="${esc(pid)}" data-flavor="${f}" data-step="0.5" aria-label="Restar medio kilo">−</button>
                <input class="qty-input kg" type="text" inputmode="decimal" placeholder="0 kg" value="${qty ? esc(fmtQty(qty)) : ''}" data-qinput="1" data-kg="1" data-pid="${esc(pid)}" data-flavor="${f}" aria-label="Kilos">
                <button class="qty-btn" type="button" data-qact="inc" data-pid="${esc(pid)}" data-flavor="${f}" data-step="0.5" aria-label="Sumar medio kilo">+</button>
                <button class="plus10" type="button" data-qact="inc" data-pid="${esc(pid)}" data-flavor="${f}" data-step="1">+1 kg</button>`;
        }
        return `
            <button class="qty-btn" type="button" data-qact="dec" data-pid="${esc(pid)}" data-flavor="${f}" data-step="1" aria-label="Restar uno">−</button>
            <input class="qty-input" type="text" inputmode="numeric" placeholder="0" value="${qty ? esc(fmtQty(qty)) : ''}" data-qinput="1" data-pid="${esc(pid)}" data-flavor="${f}" aria-label="Cantidad">
            <button class="qty-btn" type="button" data-qact="inc" data-pid="${esc(pid)}" data-flavor="${f}" data-step="1" aria-label="Sumar uno">+</button>
            <button class="plus10" type="button" data-qact="inc" data-pid="${esc(pid)}" data-flavor="${f}" data-step="10">+10</button>`;
    }

    function handleQtyArea(e, area) {
        const btn = e.target.closest('[data-qact]');
        if (btn) {
            const pid = btn.dataset.pid;
            const flavor = btn.dataset.flavor || null;
            const step = Number(btn.dataset.step) || 1;
            const dir = btn.dataset.qact === 'dec' ? -1 : 1;
            incProductQty(pid, flavor, dir * step);
            return;
        }
        const inp = e.target.closest('[data-qinput]');
        if (inp && e.type === 'change') {
            const pid = inp.dataset.pid;
            const flavor = inp.dataset.flavor || null;
            const kg = inp.dataset.kg === '1';
            const n = kg ? parseFloat(String(inp.value).replace(',', '.')) : parseInt(String(inp.value).replace(/[^0-9]/g, ''), 10);
            setProductQty(pid, flavor, isFinite(n) && n > 0 ? n : 0);
        }
    }

    function renderPosCategories() {
        const cats = activeCategories().filter(c => state.products.some(p => p.active && p.category === c.name));
        const selected = state.selectedCategories;
        const todas = selected.size === 0;
        $('posCategories').innerHTML =
            `<button class="category-chip ${todas ? 'active' : ''}" type="button" data-cat="">Todos</button>` +
            cats.map(c => `<button class="category-chip ${selected.has(c.name) ? 'active' : ''}" type="button" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join('');
    }

    function renderPOS() {
        const cats = activeCategories();
        const query = norm(state.posSearch);
        const selected = state.selectedCategories;
        const flavorList = activeFlavors();
        let html = '';
        let found = false;

        cats.forEach(cat => {
            if (selected.size && !selected.has(cat.name)) return;
            const items = state.products.filter(p => p.active && p.category === cat.name && (!query || norm(p.name).includes(query)));
            if (!items.length) return;
            found = true;

            html += `<section class="categoria" id="cat-${esc(cat.name)}">
                <div class="titulo-categoria">
                    <h2>${esc(cat.name)}</h2>
                    <span class="cantidad-cat">${items.length} opcion${items.length === 1 ? '' : 'es'}</span>
                </div>
                <div class="grid">`;

            items.forEach(p => {
                const kg = isKiloProduct(p);
                const hasFlavors = !!p.has_flavors;
                const destFlavor = hasFlavors ? 'Natural' : null;
                const qty = hasFlavors ? lineQty(p.id, destFlavor) : lineQty(p.id, null);
                const sabTotal = hasFlavors ? productFlavorQty(p.id) : 0;
                const sabTxt = sabTotal > 0 ? (kg ? fmtQty(sabTotal) + ' kg' : fmtQty(sabTotal)) : '';
                const priceHtml = p.price == null
                    ? `<div class="price noprice">Sin precio configurado</div>`
                    : `<div class="price">$${money(p.price)}${kg ? ' <small>/ kg</small>' : ''}</div>`;
                const media = p.image
                    ? `<div class="product-media"><img src="${esc(CONFIG.IMG_BASE + p.image)}" alt="${esc(p.name)}" loading="lazy" onerror="this.parentElement.classList.add('no-image');this.remove()"></div>`
                    : `<div class="product-media no-image"></div>`;

                html += `
                <article class="product">
                    ${media}
                    <div class="product-info">
                        <div class="name">${esc(p.name)}</div>
                        ${priceHtml}
                        <div class="product-actions">
                            ${qtyControlsHTML(p.id, destFlavor, qty, kg)}
                        </div>
                        ${hasFlavors ? `<button class="sabores-btn ${sabTotal > 0 ? 'has-qty' : ''}" type="button" data-pos-act="flavors" data-pid="${esc(p.id)}">🧀 Elegir sabores${sabTxt ? ' (' + esc(sabTxt) + ')' : ''}</button>` : ''}
                    </div>
                </article>`;
            });

            html += `</div></section>`;
        });

        $('posProducts').innerHTML = html;
        $('posEmpty').classList.toggle('show', !found);
        if (query && !found) {
            $('posEmpty').innerHTML = `<div class="emoji">🔎</div><div>No encontramos “${esc(state.posSearch)}”.</div>`;
        } else if (selected.size && !found) {
            $('posEmpty').innerHTML = `<div class="emoji">🧀</div><div>No hay productos activos en esa categoría.</div>`;
        } else {
            $('posEmpty').innerHTML = `<div class="emoji">🔎</div><div>No encontramos ese producto.</div>`;
        }
        renderPosCategories();
        updatePosSummary();
        renderEditBanner();
    }

    function renderEditBanner() {
        const banner = $('editBanner');
        const cancelBtn = $('btnCancelEdit');
        if (state.editingOrder) {
            banner.classList.remove('hidden');
            banner.innerHTML = `<span>✏️ Editando el pedido <b>#${esc(state.editingOrder.order_number)}</b>${state.editingOrder.customer_name ? ' · ' + esc(state.editingOrder.customer_name) : ''}</span>`;
            cancelBtn.classList.remove('hidden');
        } else {
            banner.classList.add('hidden');
            banner.innerHTML = '';
            cancelBtn.classList.add('hidden');
        }
    }

    /* ==================== HOJA DE SABORES ==================== */
    function openFlavors(pid) {
        const p = productById(pid);
        if (!p || !p.has_flavors) return;
        if (!activeFlavors().length) { toast('No hay sabores activos cargados en el catálogo.', 'err'); return; }
        if (p.price == null) { toast('Falta configurar el precio de ' + p.name, 'err'); return; }
        state.flavorBaseId = pid;
        renderFlavors();
        openSheet('flavorsSheet');
    }

    function renderFlavors() {
        const p = productById(state.flavorBaseId);
        if (!p) return;
        const kg = isKiloProduct(p);
        const total = productFlavorQty(p.id);
        const flavs = activeFlavors();
        $('flavorsTitle').textContent = p.name;
        const rows = flavs.map(f => {
            const q = lineQty(p.id, f.name);
            return `
            <div class="flav-row">
                <span class="flav-name">${esc(f.name)}</span>
                <div class="flav-controls">${qtyControlsHTML(p.id, f.name, q, kg)}</div>
            </div>`;
        }).join('');
        $('flavorsBody').innerHTML = `
            <div class="hint" style="margin-bottom:6px">$${money(p.price || 0)} ${kg ? 'por kg · kilos de cada sabor' : 'c/u · cantidad de cada sabor'}</div>
            ${rows || '<div class="empty-inline">No hay sabores activos.</div>'}
            <div class="flav-total"><span>Total ${kg ? 'en kilos' : 'de quesos'}</span><strong>${kg ? fmtQty(total) + ' kg' : fmtQty(total)}</strong></div>
            <button class="btn gold wide" type="button" data-flav-close>Listo · ${kg ? fmtQty(total) + ' kg' : fmtQty(total) + ' quesos'}</button>`;
    }

    /* ==================== CARRITO: RENDER ==================== */
    function renderCart() {
        const list = $('cartList');
        if (!list) return;
        if (!state.cart.length) {
            list.innerHTML = `<div class="cart-empty">Tu carrito está vacío.<br>Agregá productos para armar el pedido.</div>`;
            updatePosSummary();
            return;
        }
        list.innerHTML = state.cart.map(l => {
            const kg = isKiloLine(l);
            const thumb = l.image
                ? `<img src="${esc(CONFIG.IMG_BASE + l.image)}" alt="" onerror="this.style.visibility='hidden'">`
                : `<div class="ci-ico">${l.libre ? '📝' : '🧀'}</div>`;
            return `
            <div class="cart-item" data-key="${esc(l.key)}">
                ${thumb}
                <div>
                    <div class="cart-item-name">${esc(l.product_name)}${l.flavor ? ` <span class="muted">· ${esc(l.flavor)}</span>` : ''}${l.libre ? ' <span class="src-pill">Libre</span>' : ''}</div>
                    <div class="cart-item-price">
                        ${fmtQty(l.qty)}${kg ? ' kg' : ''} × $<input type="text" inputmode="${kg ? 'decimal' : 'numeric'}" value="${esc(fmtQty(l.unit_price))}" data-cart-act="price" onfocus="this.select()" aria-label="Precio unitario">${kg ? '/kg' : ''} = $${money(lineSubtotal(l))}
                    </div>
                </div>
                <div class="cart-item-controls">
                    <button class="mini-btn" type="button" data-cart-act="dec" data-step="${kg ? 0.5 : 1}" aria-label="Restar">−</button>
                    ${kg
                        ? `<input class="cart-qty" type="text" inputmode="decimal" value="${esc(fmtQty(l.qty))}" data-cart-act="qty" onfocus="this.select()" aria-label="Kilos">`
                        : `<span style="min-width:18px;text-align:center;font-weight:800">${fmtQty(l.qty)}</span>`}
                    <button class="mini-btn" type="button" data-cart-act="inc" data-step="${kg ? 0.5 : 1}" aria-label="Sumar">+</button>
                    <button class="cart-remove" type="button" data-cart-act="remove" title="Quitar" aria-label="Quitar">×</button>
                </div>
            </div>`;
        }).join('');
        updatePosSummary();
    }


    /* ==================== GUARDAR PEDIDO ==================== */
    function uuid() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
    }

    function findCustomerByName(name) {
        const n = norm(name);
        if (!n) return null;
        return state.customers.find(c => norm(c.name) === n) || null;
    }

    function syncCartCustomerUI() {
        const name = $('cartCustomer').value.trim();
        const hint = $('cartCustomerHint');
        if (!hint) return;
        if (!name) {
            hint.textContent = 'Si escribís un cliente nuevo, se crea automáticamente al guardar.';
            return;
        }
        const c = findCustomerByName(name);
        if (c && c.active !== false) {
            hint.textContent = 'Cliente existente' + (c.phone ? ' · ' + c.phone : '') + (c.address ? ' · ' + c.address : '');
            if (!$('cartPhone').value.trim() && c.phone) $('cartPhone').value = c.phone;
        } else if (c) {
            hint.textContent = 'Ese cliente está inactivo. Se reactiva automáticamente al guardar.';
        } else {
            hint.textContent = 'Cliente nuevo: se crea automáticamente al guardar.';
        }
    }

    function resetCartCustomerFields() {
        $('cartCustomer').value = '';
        $('cartPhone').value = '';
        $('cartDelivery').value = '';
        $('cartNotes').value = '';
        syncCartCustomerUI();
    }

    async function resolveCustomer() {
        const nameInput = $('cartCustomer').value.trim();
        const name = nameInput || 'Consumidor final';
        const phone = $('cartPhone').value.trim();
        let c = findCustomerByName(name);

        if (c) {
            const patch = {};
            if (phone && phone !== (c.phone || '')) patch.phone = phone;
            if (c.active === false) patch.active = true;
            if (Object.keys(patch).length) {
                const { data, error } = await db.from('customers').update(patch).eq('id', c.id)
                    .select('id,name,phone,address,notes,active,created_at').single();
                if (error) throw error;
                c = data;
                const i = state.customers.findIndex(x => x.id === c.id);
                if (i >= 0) state.customers[i] = c;
            }
        } else {
            const { data, error } = await db.from('customers')
                .insert({ name, phone: phone || null })
                .select('id,name,phone,address,notes,active,created_at').single();
            if (error) throw error;
            c = data;
            state.customers.push(c);
        }
        state.customers.sort((a, b) => byName(a.name, b.name));
        renderCustomersDatalist();
        return c;
    }

    function cartToRpcItems() {
        return state.cart.map(l => {
            const it = { quantity: Number(l.qty), unit_price: Number(l.unit_price) };
            if (l.product_id) {
                it.product_id = l.product_id;
                if (l.flavor) it.flavor = l.flavor;
            } else {
                it.product_name = l.product_name;
                it.category = l.category || CATEGORY_FALLBACK;
                if (l.flavor) it.flavor = l.flavor;
            }
            return it;
        });
    }

    async function fetchOrder(id) {
        const { data, error } = await db.from('orders')
            .select('id,order_number,customer_id,customer_name,status,notes,total,delivery_date,created_at,updated_at,order_items(id,product_id,product_name,category,flavor,quantity,unit_price,subtotal)')
            .eq('id', id).single();
        if (error) throw error;
        return data;
    }

    function showSavedSheet(order, wasEditing) {
        state.lastSaved = order;
        $('savedTitle').textContent = wasEditing ? 'Pedido actualizado' : 'Pedido guardado';
        $('savedMsg').innerHTML = `
            <div class="big-check">✅</div>
            <div>Pedido <strong>#${esc(order.order_number)}</strong> ${wasEditing ? 'actualizado' : 'guardado'}</div>
            <div class="meta">${esc(order.customer_name || '')} · $${money(order.total)}</div>`;
        closeCart();
        openSheet('savedSheet');
    }

    async function saveOrder(opts) {
        opts = opts || {};
        if (!state.cart.length) {
            toast('Agregá al menos un producto al pedido.', 'err');
            return null;
        }
        const btn = opts.button || $('btnSaveOrder');
        const prev = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = opts.savingLabel || 'Guardando…'; }
        try {
            const customer = await resolveCustomer();
            const editing = state.editingOrder;
            const params = {
                p_id: editing ? editing.id : null,
                p_request_id: editing ? null : uuid(),
                p_customer_id: customer.id,
                p_items: cartToRpcItems(),
                p_notes: $('cartNotes').value.trim() || null,
                p_delivery_date: $('cartDelivery').value || null
            };
            const { data: savedId, error } = await db.rpc('lf_save_order', params);
            if (error) throw error;
            const id = Array.isArray(savedId) ? savedId[0] : savedId;
            if (!id) throw new Error('Supabase no devolvió el pedido guardado.');
            const order = await fetchOrder(id);

            state.editingOrder = null;
            clearCart();
            resetCartCustomerFields();
            renderEditBanner();
            state.lastSaved = order;
            if (!opts.suppressSheet) showSavedSheet(order, !!editing);
            if (opts.printAfter) setTimeout(() => printSavedOrder(), 250);
            loadOrders().catch(() => { });
            return order;
        } catch (e) {
            console.error(e);
            toast('No se pudo guardar el pedido: ' + errText(e), 'err', 5500);
            return null;
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = prev; }
        }
    }

    /* ==================== TICKETS / IMPRESIÓN ==================== */
    function itemIsKilo(it) {
        if (it.unit) return it.unit === 'kg';
        const p = it.product_id ? productById(it.product_id) : null;
        if (p) return isKiloProduct(p);
        return false;
    }

    function categorySortIndex(name) {
        const c = state.categories.find(x => x.name === name);
        return c ? (Number(c.sort) || 0) : 90;
    }

    function groupByCategory(items) {
        const map = new Map();
        items.forEach(it => {
            const cat = it.category || CATEGORY_FALLBACK;
            if (!map.has(cat)) map.set(cat, []);
            map.get(cat).push(it);
        });
        return Array.from(map.entries()).sort((a, b) => (categorySortIndex(a[0]) - categorySortIndex(b[0])) || byName(a[0], b[0]));
    }

    function buildOrderFromCart() {
        return {
            order_number: null,
            customer_name: $('cartCustomer').value.trim() || 'CLIENTE',
            delivery_date: $('cartDelivery').value || null,
            notes: $('cartNotes').value.trim() || null,
            total: cartTotal(),
            created_at: new Date().toISOString(),
            items: state.cart.map(l => ({
                product_id: l.product_id,
                product_name: l.product_name,
                flavor: l.flavor,
                category: l.category,
                unit: l.unit,
                quantity: l.qty,
                unit_price: l.unit_price,
                subtotal: lineSubtotal(l)
            }))
        };
    }

    function buildTicketHTML(order) {
        const items = order.items || order.order_items || [];
        const groups = groupByCategory(items);
        const fecha = dateTimeFmt(order.created_at) || new Date().toLocaleString('es-AR');

        let h = `<div><div style="text-align:center"><h2>LA FÁBRICA</h2><p>Artesanales de Calidad</p><p>--------------------------------</p>`;
        if (order.order_number != null) h += `<p><b>PEDIDO: #${esc(order.order_number)}</b></p>`;
        h += `<p>FECHA: ${esc(fecha)}</p><p>CLIENTE: ${esc(order.customer_name || 'CLIENTE')}</p>`;
        if (order.delivery_date) h += `<p>ENTREGA: ${esc(dateFmt(order.delivery_date))}</p>`;
        h += `<p>--------------------------------</p></div>`;

        groups.forEach(([cat, list]) => {
            h += `<div class="categoria-ticket">${esc(String(cat).toUpperCase())}</div><table>`;
            list.forEach(it => {
                const q = Number(it.quantity) || 0;
                const pu = Number(it.unit_price) || 0;
                const sub = it.subtotal != null ? Number(it.subtotal) : round2(q * pu);
                const kg = itemIsKilo(it);
                const name = esc(it.product_name) + (it.flavor ? ' - ' + esc(it.flavor) : '');
                const det = kg ? `${fmtQty(q)} kg x $${money(pu)}/kg` : `${fmtQty(q)} x $${money(pu)}`;
                h += `<tr><td>${name}<br>${det}</td><td>$${money(sub)}</td></tr>`;
            });
            h += `</table>`;
        });

        h += `<div style="text-align:center"><p>--------------------------------</p><h3>TOTAL: $${money(order.total)}</h3><p>--------------------------------</p>`;
        if (order.notes) h += `<p><strong>NOTA:</strong><br>${esc(order.notes).replace(/\n/g, '<br>')}</p>`;
        h += `<p style="margin-top:8px">¡Muchas gracias por su compra!</p></div></div>`;
        return h;
    }

    function printHTML(html) {
        $('print-container').innerHTML = html;
        window.print();
    }

    async function sendThermalTicket(payload) {
        const params = new URLSearchParams({
            accion: 'crear', cliente: payload.cliente || 'CLIENTE',
            detalle: payload.detalle || '', total: String(payload.total || 0),
            items: JSON.stringify(payload.items || [])
        });
        const response = await fetch(THERMAL_PRINT_API + '?' + params.toString(), { method: 'GET', cache: 'no-store' });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || 'El servidor de impresión no confirmó el envío.');
        return result;
    }

    async function printOrderTicket(order) {
        const items = order.items || order.order_items || [];
        const ticket = buildTicketHTML(order);
        try {
            if (!order.id) throw new Error('El pedido todavía no está guardado.');
            const { error } = await db.rpc('lf_save_order_print', { p_order_id: order.id, p_ticket: ticket });
            if (error) throw error;
        } catch (e) {
            console.error(e);
            toast('No se pudo guardar el registro de impresión: ' + errText(e), 'err', 6000);
            return;
        }
        const thermalItems = items.map(it => ({
            nombre: String(it.product_name || 'Producto') + (it.flavor ? ' - ' + it.flavor : '') + (itemIsKilo(it) ? ' (kg)' : ''),
            precio: Number(it.unit_price) || 0,
            cantidad: Number(it.quantity) || 0,
            categoria: it.category || CATEGORY_FALLBACK
        }));
        try {
            const result = await sendThermalTicket({
                cliente: order.customer_name || 'CLIENTE', detalle: order.notes || '',
                total: order.total, items: thermalItems
            });
            toast(`Pedido #${result.numero || order.order_number} enviado a la impresora térmica ✅`, 'ok', 5000);
        } catch (e) {
            console.error(e);
            toast('No respondió la impresora automática. Se abrirá la impresión térmica del navegador.', 'warn', 6000);
            printHTML(ticket);
        }
        loadOrderPrintHistory().catch(() => {});
    }

    async function printDefaultCart() {
        if (!state.cart.length) { toast('Agregá al menos un producto al pedido.', 'err'); return; }
        const order = await saveOrder({ suppressSheet: true });
        if (order) await printOrderTicket(order);
    }

    async function printSavedOrder() {
        if (!state.lastSaved) { toast('No hay un pedido guardado para imprimir.', 'err'); return; }
        await printOrderTicket(state.lastSaved);
    }

    async function loadOrderPrintHistory() {
        const box = $('orderPrintHistory');
        if (!box) return;
        box.textContent = 'Cargando historial de pedidos impresos…';
        const { data, error } = await db.from('order_print_history')
            .select('id,order_number,printed_at,snapshot')
            .order('printed_at', { ascending: false }).limit(100);
        if (error) { box.textContent = 'Historial de pedidos impresos no disponible.'; return; }
        box.innerHTML = '<h2>Historial de pedidos impresos</h2>';
        if (!data || !data.length) { box.append('Todavía no hay pedidos impresos.'); return; }
        data.forEach(row => {
            const order = (row.snapshot || {}).order || {};
            const items = (row.snapshot || {}).items || [];
            const details = document.createElement('details');
            const summary = document.createElement('summary');
            summary.textContent = `Pedido #${row.order_number} · ${order.customer_name || 'CLIENTE'} · ` +
                new Date(row.printed_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
            const body = document.createElement('div');
            body.style.whiteSpace = 'pre-wrap';
            body.textContent = (items || []).map(it =>
                String(it.product_name || 'Producto') + (it.flavor ? ' · ' + it.flavor : '') +
                ': ' + fmtQty(it.quantity) + (it.unit_price ? ' × $' + money(it.unit_price) : '')
            ).join('\\n') + '\\nTotal: $' + money(order.total || 0);
            details.append(summary, body);
            box.appendChild(details);
        });
    }

    /* ==================== MENSAJES WHATSAPP / COPIAR ==================== */
    function buildCartMessage(nameOverride) {
        const name = (nameOverride || $('cartCustomer').value.trim() || 'CLIENTE');
        let m = `🧀 *PEDIDO - LA FÁBRICA*\n👤 Cliente: ${name}\n--------------------------\n`;
        groupByCategory(state.cart).forEach(([cat, list]) => {
            m += `\n*${String(cat).toUpperCase()}*\n`;
            list.forEach(l => {
                const kg = isKiloLine(l);
                m += `• ${lineFullName(l)} ${lineQtyTxt(l)} — ${money(l.unit_price)}${kg ? '/kg' : ' c/u'} — Subtotal: ${money(lineSubtotal(l))}\n`;
            });
        });
        m += `\n💰 *Total: $${money(cartTotal())}*`;
        const note = $('cartNotes').value.trim();
        if (note) m += `\n\n📝 Nota: ${note}`;
        return m;
    }

    function buildOrderMessage(order) {
        const items = order.items || order.order_items || [];
        let m = `🧀 *PEDIDO - LA FÁBRICA*${order.order_number != null ? ' #' + order.order_number : ''}\n👤 Cliente: ${order.customer_name || 'CLIENTE'}\n--------------------------\n`;
        groupByCategory(items).forEach(([cat, list]) => {
            m += `\n*${String(cat).toUpperCase()}*\n`;
            list.forEach(it => {
                const q = Number(it.quantity) || 0;
                const pu = Number(it.unit_price) || 0;
                const sub = it.subtotal != null ? Number(it.subtotal) : round2(q * pu);
                const kg = itemIsKilo(it);
                const name = it.product_name + (it.flavor ? ' - ' + it.flavor : '');
                m += `• ${name} ${kg ? fmtQty(q) + ' kg' : 'x' + fmtQty(q)} — ${money(pu)}${kg ? '/kg' : ' c/u'} — Subtotal: ${money(sub)}\n`;
            });
        });
        m += `\n💰 *Total: $${money(order.total)}*`;
        if (order.notes) m += `\n\n📝 Nota: ${order.notes}`;
        return m;
    }

    function openWhatsapp(text) {
        const num = String(CONFIG.WHATSAPP_NUMBER || '').replace(/\D/g, '');
        window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (_) { }
            ta.remove();
            return ok;
        }
    }

    async function handleWhatsappCart() {
        if (!state.cart.length) { toast('Tu carrito está vacío.', 'err'); return; }
        openWhatsapp(buildCartMessage());
    }

    async function handleCopyCart() {
        if (!state.cart.length) { toast('Tu carrito está vacío.', 'err'); return; }
        const ok = await copyText(buildCartMessage());
        toast(ok ? 'Pedido copiado ✅' : 'No se pudo copiar. Probá de nuevo.', ok ? 'ok' : 'err');
    }

    function handleWhatsappSaved() {
        if (!state.lastSaved) { toast('No hay un pedido guardado.', 'err'); return; }
        openWhatsapp(buildOrderMessage(state.lastSaved));
    }

    /* ==================== PEGAR PEDIDO DE WHATSAPP ==================== */
    const ALIAS_SABORES = [
        ['chimichurri', 'Chimichurri'], ['chimi', 'Chimichurri'],
        ['pimienta negra', 'Pimienta negra'], ['pimienta', 'Pimienta negra'],
        ['naturales', 'Natural'], ['natural', 'Natural'],
        ['oregano', 'Orégano'], ['aji', 'Ají'],
        ['provenzal', 'Provenzal'], ['albahaca', 'Albahaca'], ['pesto', 'Pesto'],
        ['locoto', 'Locoto'], ['venezolano', 'Venezolano']
    ];
    const PRODUCT_ALIASES = [
        ['criollitos vacio', 'Criollitos al vacío'],
        ['criollo grande', 'Queso Criollo Grande'],
        ['criollo grande envasado', 'Criollo Grande Envasado'],
        ['queso barra', 'Queso criollo en barra'],
        ['barra de queso', 'Queso criollo en barra'],
        ['salame por kilo', 'Salames por kilo'],
        ['salame kilo', 'Salames por kilo'],
        ['salames kilo', 'Salames por kilo'],
        ['quesillos x 10', 'Quesillos x10']
    ];
    let catalogMatcher = null;

    function buildCatalogMatcher() {
        const products = state.products.filter(p => p.active);
        const flavs = activeFlavors();
        const map = new Map();
        const aliasesForFlavor = fname => {
            const set = new Set([norm(fname)]);
            ALIAS_SABORES.forEach(([a, canon]) => { if (canon === fname) set.add(a); });
            return Array.from(set);
        };
        const baseNamesFor = p => {
            const set = new Set([norm(p.name)]);
            PRODUCT_ALIASES.forEach(([alias, canon]) => { if (canon === p.name) set.add(alias); });
            return Array.from(set);
        };
        products.forEach(p => {
            const bases = baseNamesFor(p);
            if (p.has_flavors && flavs.length) {
                bases.forEach(base => {
                    // Sin sabor indicado: se toma como Natural.
                    if (!map.has(base)) map.set(base, { product: p, flavor: 'Natural' });
                    flavs.forEach(f => {
                        const fa = aliasesForFlavor(f.name);
                        [base + ' - ', base + ' ', base + ' ('].forEach((prefix, idx) => {
                            fa.forEach(alias => {
                                const text = idx === 2 ? prefix + alias + ')' : prefix + alias;
                                if (!map.has(text)) map.set(text, { product: p, flavor: f.name });
                            });
                        });
                    });
                });
            } else {
                bases.forEach(base => { if (!map.has(base)) map.set(base, { product: p, flavor: null }); });
            }
        });
        catalogMatcher = { map, products, flavs };
        return catalogMatcher;
    }

    function normalizeFlavorToken(token) {
        const n = norm(token);
        if (!n) return null;
        const hit = ALIAS_SABORES.find(([a]) => a === n);
        if (hit) return hit[1];
        const f = state.flavors.find(x => norm(x.name) === n);
        return f ? f.name : null;
    }

    function cleanPastedName(name) {
        return String(name || '').replace(/\(\s*kg\s*\)/ig, ' ').replace(/\s+kg\s*$/i, '').replace(/\s+/g, ' ').trim();
    }

    function matchCatalogItem(rawName) {
        if (!catalogMatcher) buildCatalogMatcher();
        const n = norm(cleanPastedName(rawName));
        if (!n) return null;
        return catalogMatcher.map.get(n) || null;
    }

    function resolvePastedItem(raw) {
        const nameClean = cleanPastedName(raw.rawName);
        const match = matchCatalogItem(nameClean);
        const parsedSub = raw.parsedSubtotal;
        if (match) {
            const p = match.product;
            const kg = isKiloProduct(p);
            return {
                product_id: p.id,
                product_name: p.name,
                flavor: p.has_flavors ? (match.flavor || 'Natural') : null,
                category: p.category,
                unit: kg ? 'kg' : 'unidad',
                qty: kg ? round3(raw.qty) : Math.round(raw.qty),
                unit_price: round2(raw.unitPrice),
                base_price: p.price,
                image: p.image,
                matched: true,
                libre: false,
                rawName: nameClean,
                parsedSubtotal: parsedSub
            };
        }
        // Producto que no está en el catálogo: se guarda como ítem libre.
        let flavor = null;
        let baseName = nameClean;
        const idx = nameClean.lastIndexOf(' - ');
        if (idx > 0) {
            const maybe = normalizeFlavorToken(nameClean.slice(idx + 3));
            if (maybe) {
                flavor = maybe;
                baseName = nameClean.slice(0, idx).trim();
            }
        }
        return {
            product_id: null,
            product_name: baseName || nameClean || 'Producto',
            flavor,
            category: raw.category || CATEGORY_FALLBACK,
            unit: raw.isKg ? 'kg' : 'unidad',
            qty: raw.isKg ? round3(raw.qty) : Math.round(raw.qty),
            unit_price: round2(raw.unitPrice),
            base_price: null,
            image: null,
            matched: false,
            libre: true,
            rawName: nameClean,
            parsedSubtotal: parsedSub
        };
    }

    function parseWhatsAppOrder(text) {
        buildCatalogMatcher();
        const lines = String(text || '').replace(/\*/g, '').split(/\r?\n/);
        let cliente = '', total = null, cat = '', enNota = false;
        const nota = [], rawItems = [], ignoradas = [];
        const catsNorm = state.categories.map(c => [norm(c.name), c.name]);

        // Formato actual: "• Criollitos - Natural x6 — 4.900 c/u — Subtotal: 29.400"
        const reNew = /^(.+?)\s+(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(kg)?\s*[—–-]\s*\$?\s*([\d.,]+)\s*(?:\/\s*kg|c\/u|por\s*kg)?\s*(?:[—–-]\s*subtotal\s*:\s*\$?\s*([\d.,]+))?\s*$/i;
        // Formato viejo: "• Producto x6 ($40.800)" o "• Producto 2,5 kg ($27.500)"
        const reOld = /^(.+?)\s+(?:x\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*kg)\s*\(\s*\$?\s*([\d.,]+)\s*\)\s*$/i;

        for (const rawLine of lines) {
            // Saca viñetas/emojis iniciales.
            const l = rawLine.replace(/^[^0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/u, '').trim();
            if (!l) continue;

            if (enNota) { nota.push(l); continue; }

            const mNota = l.match(/^(?:notas?)\s*:\s*(.*)$/i);
            if (mNota) { enNota = true; if (mNota[1]) nota.push(mNota[1].trim()); continue; }

            const mCli = l.match(/^cliente\s*:\s*(.+)$/i);
            if (mCli) { cliente = mCli[1].trim(); continue; }

            if (/^total\s*:?\s*\$?\s*[\d.,]+/i.test(l)) {
                const mTot = l.match(/^total\s*:?\s*\$?\s*([\d.,]+)/i);
                if (mTot) total = wpMoney(mTot[1]);
                continue;
            }

            const mNew = l.match(reNew);
            if (mNew) {
                const kilos = !!mNew[3];
                const qty = wpQty(mNew[2]);
                const pu = wpMoney(mNew[4]);
                const sub = mNew[5] != null ? wpMoney(mNew[5]) : NaN;
                if (qty > 0 && isFinite(pu)) {
                    rawItems.push({ rawName: mNew[1].trim(), qty, isKg: kilos, unitPrice: pu, parsedSubtotal: isFinite(sub) ? sub : null, category: cat });
                } else {
                    ignoradas.push(l);
                }
                continue;
            }

            const mOld = l.match(reOld);
            if (mOld) {
                const kilos = mOld[3] !== undefined;
                const qty = kilos ? wpQty(mOld[3]) : parseInt(String(mOld[2]).replace(',', '.'), 10);
                const sub = wpMoney(mOld[4]);
                if (qty > 0 && isFinite(sub)) {
                    rawItems.push({ rawName: mOld[1].trim(), qty, isKg: kilos, unitPrice: sub / qty, parsedSubtotal: sub, category: cat });
                } else {
                    ignoradas.push(l);
                }
                continue;
            }

            const n = norm(l);
            const hit = catsNorm.find(c => c[0] === n);
            if (hit) { cat = hit[1]; continue; }
            if (n === norm(CATEGORY_FALLBACK)) { cat = CATEGORY_FALLBACK; continue; }
            if (/pedido/i.test(n) && n.length < 40) continue;
            if (/^[A-ZÁÉÍÓÚÜÑ\s]{3,30}$/.test(l)) {
                cat = l.charAt(0) + l.slice(1).toLowerCase();
                continue;
            }
            ignoradas.push(l);
        }

        const items = rawItems.map(resolvePastedItem).filter(it => it.qty > 0);
        const suma = round2(items.reduce((s, it) => s + round2(it.qty * it.unit_price), 0));
        const totalLeido = total !== null && isFinite(total);
        return {
            cliente: cliente || '',
            nota: nota.join('\n').trim(),
            items,
            ignoradas,
            totalLeido,
            totalDeclarado: totalLeido ? total : null,
            suma,
            total: totalLeido ? total : suma
        };
    }

    function setPasteButtons(enabled) {
        $('btnPasteToCart').disabled = !enabled;
        $('btnPasteSavePrint').disabled = !enabled;
    }

    function openPasteSheet() {
        $('pasteText').value = '';
        $('pastePreview').innerHTML = '';
        $('pasteMsg').textContent = '';
        state.lastPaste = null;
        setPasteButtons(false);
        openSheet('pasteSheet');
        setTimeout(() => { try { $('pasteText').focus(); } catch (_) { } }, 260);
    }

    function renderPastePreview() {
        const text = $('pasteText').value;
        const prev = $('pastePreview');
        $('pasteMsg').textContent = '';
        if (!text.trim()) {
            prev.innerHTML = '';
            state.lastPaste = null;
            setPasteButtons(false);
            return;
        }
        const r = parseWhatsAppOrder(text);
        state.lastPaste = r;
        if (!r.items.length) {
            prev.innerHTML = `<p style="color:var(--danger);font-size:13px;line-height:1.5">No encontré productos. Pegá el pedido tal como llega de WhatsApp, por ejemplo:<br><code>• Criollitos - Natural x6 — 4.900 c/u — Subtotal: 29.400</code></p>`;
            setPasteButtons(false);
            return;
        }
        let h = `<div class="paste-preview"><div class="pp-title">Pedido de ${esc(r.cliente || 'Consumidor final')} · ${r.items.length} ítem${r.items.length === 1 ? '' : 's'}</div>`;
        r.items.forEach(it => {
            const kg = it.unit === 'kg';
            const qTxt = kg ? fmtQty(it.qty) + ' kg' : 'x' + fmtQty(it.qty);
            const matchedTxt = it.matched ? '✓ ' + esc(it.category) : 'Sin catálogo · se guarda igual';
            h += `<div class="paste-item">
                <div class="pi-main">
                    <div>${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''}</div>
                    <div class="pi-sub">${qTxt} × $${money(it.unit_price)} ${kg ? '/kg' : 'c/u'} · ${matchedTxt}</div>
                </div>
                <div class="pi-total">$${money(it.qty * it.unit_price)}</div>
            </div>`;
        });
        h += `<div class="paste-total"><span>Total de los ítems</span><span>$${money(r.suma)}</span></div>`;
        if (r.nota) h += `<div class="hint" style="margin-top:8px"><b>Nota:</b> ${esc(r.nota).replace(/\n/g, '<br>')}</div>`;
        if (r.totalLeido && Math.abs(r.totalDeclarado - r.suma) > 0.5) {
            h += `<div class="paste-warn">⚠️ El pedido dice $${money(r.totalDeclarado)} pero los ítems suman $${money(r.suma)}. Al guardar se usa el total de los ítems.</div>`;
        }
        if (r.ignoradas.length) {
            h += `<div class="paste-warn">⚠️ No entendí estas líneas (no se cargan): ${r.ignoradas.map(esc).join(' | ')}</div>`;
        }
        h += `</div>`;
        prev.innerHTML = h;
        setPasteButtons(true);
    }

    function cleanClientName(name) {
        const n = String(name || '').trim();
        if (!n || norm(n) === 'cliente') return 'Consumidor final';
        return n;
    }

    function applyParsedToCart(parsed) {
        state.editingOrder = null;
        state.cart = [];
        state.libreSeq = 0;
        parsed.items.forEach(it => {
            if (it.product_id) {
                const p = productById(it.product_id);
                if (p) {
                    const line = makeProductLine(p, it.flavor, it.qty, it.unit_price);
                    const existing = findLine(line.key);
                    if (existing) existing.qty = isKiloLine(existing) ? round3(existing.qty + line.qty) : Math.round(existing.qty + line.qty);
                    else state.cart.push(line);
                    return;
                }
            }
            state.cart.push(makeFreeLine({
                product_name: it.product_name,
                flavor: it.flavor,
                category: it.category,
                unit: it.unit,
                qty: it.qty,
                unit_price: it.unit_price
            }));
        });

        const cli = cleanClientName(parsed.cliente);
        $('cartCustomer').value = cli;
        $('cartPhone').value = '';
        $('cartDelivery').value = '';
        const c = findCustomerByName(cli);
        if (c && c.phone) $('cartPhone').value = c.phone;
        $('cartNotes').value = parsed.nota || '';
        syncCartCustomerUI();
        renderEditBanner();
        afterCartChange();
    }

    async function handlePasteToCart() {
        if (!state.lastPaste || !state.lastPaste.items.length) return;
        applyParsedToCart(state.lastPaste);
        closeSheets();
        openCart();
        toast('Pedido cargado al carrito', 'ok');
    }

    async function handlePasteSavePrint() {
        if (!state.lastPaste || !state.lastPaste.items.length) return;
        const btns = [$('btnPasteToCart'), $('btnPasteSavePrint')];
        btns.forEach(b => { b.disabled = true; });
        try {
            applyParsedToCart(state.lastPaste);
            closeSheets();
            await saveOrder({ printAfter: true });
        } finally {
            const enabled = !!(state.lastPaste && state.lastPaste.items.length);
            setPasteButtons(enabled);
        }
    }

    async function handlePasteFromClipboard() {
        try {
            const t = await navigator.clipboard.readText();
            if (t && t.trim()) {
                $('pasteText').value = t;
                renderPastePreview();
            } else {
                $('pasteMsg').textContent = 'No hay nada copiado. Copiá el pedido de WhatsApp y volvé a intentar.';
            }
        } catch (e) {
            $('pasteMsg').textContent = 'No pude leer el portapapeles. Tocá el cuadro de texto, mantené apretado y elegí Pegar.';
        }
    }

    /* ==================== ELEGIR CLIENTE ==================== */
    function renderCustomerPicker() {
        const q = norm($('customerPickerSearch').value);
        const list = state.customers
            .filter(c => c.active !== false)
            .filter(c => !q || norm(c.name).includes(q) || norm(c.phone || '').includes(q))
            .slice()
            .sort((a, b) => byName(a.name, b.name));
        if (!list.length) {
            $('customerPickerList').innerHTML = `<div class="empty-inline">No hay clientes activos que coincidan.</div>`;
            return;
        }
        $('customerPickerList').innerHTML = list.map(c => `
            <button type="button" class="mini-item" data-pick-customer="${esc(c.id)}" style="width:100%;text-align:left">
                <div class="mi-main">
                    <strong>${esc(c.name)}</strong>
                    <small>${esc([c.phone, c.address].filter(Boolean).join(' · ') || 'Sin teléfono')}</small>
                </div>
                <div class="mi-side">Elegir</div>
            </button>`).join('');
    }

    function openCustomerPicker() {
        $('customerPickerSearch').value = '';
        renderCustomerPicker();
        openSheet('customerPickerSheet');
    }

    function pickCustomer(id) {
        const c = state.customers.find(x => x.id === id);
        if (!c) return;
        $('cartCustomer').value = c.name;
        $('cartPhone').value = c.phone || '';
        syncCartCustomerUI();
        closeSheets();
        toast('Cliente: ' + c.name, 'ok');
    }


    /* ==================== PEDIDOS GUARDADOS ==================== */
    async function loadOrders() {
        const { data, error } = await db.from('orders')
            .select('id,order_number,customer_id,customer_name,status,notes,total,delivery_date,created_at,updated_at,order_items(id,product_id,product_name,category,flavor,quantity,unit_price,subtotal)')
            .order('created_at', { ascending: false })
            .limit(300);
        if (error) throw error;
        state.orders = data || [];
        state.ordersLoaded = true;
        renderOrders();
    }

    function orderItemText(it) {
        const kg = itemIsKilo(it);
        const q = kg ? fmtQty(it.quantity) + ' kg' : 'x' + fmtQty(it.quantity);
        return `<b>${esc(q)}</b> ${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''} <span class="meta">($${money(it.subtotal)})</span>`;
    }

    function renderOrders() {
        const q = norm($('ordersSearch').value);
        const all = state.orders;

        // Chips de estado con contadores.
        const countFor = st => all.filter(o => o.status === st).length;
        let chips = `<button class="chip ${state.ordersStatus === 'todos' ? 'active' : ''}" type="button" data-order-status="todos">Todos (${all.length})</button>`;
        STATUS_KEYS.forEach(s => {
            chips += `<button class="chip ${state.ordersStatus === s ? 'active' : ''}" type="button" data-order-status="${s}">${esc(STATUS[s].label)} (${countFor(s)})</button>`;
        });
        $('ordersStatusChips').innerHTML = chips;

        const filtered = all.filter(o => {
            if (state.ordersStatus !== 'todos' && o.status !== state.ordersStatus) return false;
            if (!q) return true;
            return norm(o.customer_name || '').includes(q) || String(o.order_number || '').includes(q.replace('#', '')) || norm(o.notes || '').includes(q);
        });
        const totalVal = round2(filtered.filter(o => o.status !== 'cancelado').reduce((s, o) => s + Number(o.total || 0), 0));
        $('ordersSummary').textContent = `${filtered.length} pedido${filtered.length === 1 ? '' : 's'} · Total (sin cancelados): $${money(totalVal)}`;

        if (!filtered.length) {
            $('ordersList').innerHTML = `<div class="empty-inline">${all.length ? 'No hay pedidos que coincidan con el filtro.' : 'Todavía no hay pedidos guardados. Armá uno desde la pestaña Pedidos.'}</div>`;
            return;
        }

        $('ordersList').innerHTML = filtered.map(o => {
            const st = STATUS[o.status] || { label: o.status, cls: '' };
            const items = o.order_items || [];
            const canEdit = !FINAL_STATUS.includes(o.status) || state.isAdmin;
            return `
            <article class="order-card" data-order-id="${esc(o.id)}">
                <div class="order-top">
                    <div class="order-main">
                        <div><span class="order-num">#${esc(o.order_number)}</span> <span class="order-customer">${esc(o.customer_name || 'Cliente')}</span></div>
                        <div class="meta">${esc(dateTimeFmt(o.created_at))}${o.delivery_date ? ' · Entrega: ' + esc(dateFmt(o.delivery_date)) : ''} · ${items.length} ítem${items.length === 1 ? '' : 'es'}</div>
                        <div style="margin-top:5px"><span class="pill ${st.cls}">${esc(st.label)}</span></div>
                    </div>
                    <div class="order-right">
                        <span class="money">$${money(o.total)}</span>
                    </div>
                </div>
                <div class="order-items">
                    ${items.length ? items.map(it => `<div class="order-item-line">${orderItemText(it)}</div>`).join('') : '<span class="meta">Sin ítems</span>'}
                </div>
                ${o.notes ? `<div class="order-note">📝 ${esc(o.notes)}</div>` : ''}
                <div class="order-actions">
                    <select class="status-select" data-order-status-select="${esc(o.id)}" aria-label="Cambiar estado">
                        ${STATUS_KEYS.map(s => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${esc(STATUS[s].label)}</option>`).join('')}
                    </select>
                    <button class="mini-btn2" type="button" data-order-act="edit" ${canEdit ? '' : 'disabled title="Solo el administrador puede editar pedidos entregados o cancelados"'}>✏️ Editar</button>
                    <button class="mini-btn2" type="button" data-order-act="print">🖨️ Imprimir</button>
                    <button class="mini-btn2" type="button" data-order-act="wa">📱 WhatsApp</button>
                    <button class="mini-btn2" type="button" data-order-act="copy">📋 Copiar</button>
                </div>
            </article>`;
        }).join('');
    }

    async function changeOrderStatus(id, status, selectEl) {
        const order = state.orders.find(o => o.id === id);
        if (!order || order.status === status) return;
        if (selectEl) selectEl.disabled = true;
        try {
            const { error } = await db.rpc('lf_set_order_status', { p_id: id, p_status: status });
            if (error) throw error;
            order.status = status;
            toast(`Pedido #${order.order_number}: ${STATUS[status] ? STATUS[status].label : status}`, 'ok');
            renderOrders();
        } catch (e) {
            console.error(e);
            toast('No se pudo cambiar el estado: ' + errText(e), 'err', 5000);
            renderOrders();
        }
    }

    function handleOrderAction(action, order) {
        if (!order) return;
        if (action === 'edit') startEditOrder(order);
        else if (action === 'print') printOrderTicket(order);
        else if (action === 'wa') openWhatsapp(buildOrderMessage(order));
        else if (action === 'copy') copyText(buildOrderMessage(order)).then(ok => toast(ok ? 'Pedido copiado ✅' : 'No se pudo copiar.', ok ? 'ok' : 'err'));
    }

    function startEditOrder(order) {
        if (!order) return;
        if (FINAL_STATUS.includes(order.status) && !state.isAdmin) {
            toast('Solo el administrador puede editar pedidos entregados o cancelados.', 'err');
            return;
        }
        state.cart = [];
        state.libreSeq = 0;
        (order.order_items || order.items || []).forEach(it => {
            const p = it.product_id ? productById(it.product_id) : null;
            const qty = Number(it.quantity) || 0;
            const pu = Number(it.unit_price) || 0;
            const flavor = it.flavor || null;
            const flavorOk = !p || !p.has_flavors || !flavor || activeFlavors().some(f => f.name === flavor);
            if (p && p.active && flavorOk) {
                const line = makeProductLine(p, flavor, qty, pu);
                const existing = findLine(line.key);
                if (existing) existing.qty = isKiloLine(existing) ? round3(existing.qty + qty) : Math.round(existing.qty + qty);
                else state.cart.push(line);
            } else {
                state.cart.push(makeFreeLine({
                    product_name: it.product_name,
                    flavor,
                    category: it.category || (p ? p.category : CATEGORY_FALLBACK),
                    unit: (p && isKiloProduct(p)) ? 'kg' : 'unidad',
                    qty,
                    unit_price: pu
                }));
            }
        });
        state.editingOrder = order;
        const cust = customerById(order.customer_id);
        $('cartCustomer').value = order.customer_name || (cust ? cust.name : '');
        $('cartPhone').value = cust && cust.phone ? cust.phone : '';
        $('cartDelivery').value = order.delivery_date || '';
        $('cartNotes').value = order.notes || '';
        syncCartCustomerUI();
        closeSheets();
        switchView('pedidos');
        renderEditBanner();
        afterCartChange();
        openCart();
        toast(`Editando pedido #${order.order_number}`);
    }

    function cancelEditOrder() {
        if (!state.editingOrder) return;
        const num = state.editingOrder.order_number;
        state.editingOrder = null;
        clearCart();
        resetCartCustomerFields();
        renderEditBanner();
        closeCart();
        toast(`Edición del pedido #${num} cancelada`);
    }

    /* ==================== CLIENTES ==================== */
    function renderCustomers() {
        const q = norm($('customersSearch').value);
        const filter = state.customersFilter;
        $$('#customersFilterChips .chip').forEach(ch => ch.classList.toggle('active', ch.dataset.customerFilter === filter));

        const list = state.customers
            .filter(c => {
                if (filter === 'active') return c.active !== false;
                if (filter === 'inactive') return c.active === false;
                return true;
            })
            .filter(c => !q || norm(c.name).includes(q) || norm(c.phone || '').includes(q) || norm(c.address || '').includes(q))
            .slice()
            .sort((a, b) => byName(a.name, b.name));

        if (!list.length) {
            const txt = state.customers.length ? 'No hay clientes que coincidan con la búsqueda.' : 'Todavía no hay clientes. Podés agregarlos acá o se crean solos al guardar un pedido.';
            $('customersList').innerHTML = `<div class="empty-inline">${txt}</div>`;
            return;
        }

        $('customersList').innerHTML = list.map(c => {
            const initial = (c.name || '?').trim().charAt(0).toUpperCase() || '?';
            const metaParts = [c.phone, c.address].filter(Boolean).join(' · ');
            return `
            <div class="person-card" data-customer-id="${esc(c.id)}">
                <div class="person-main">
                    <div class="person-avatar">${esc(initial)}</div>
                    <div style="min-width:0">
                        <strong>${esc(c.name)}</strong>
                        <div class="meta">${esc(metaParts || 'Sin teléfono ni dirección')}</div>
                        ${c.notes ? `<div class="meta">📝 ${esc(c.notes)}</div>` : ''}
                        ${c.active === false ? `<div style="margin-top:5px"><span class="pill bad">Inactivo</span></div>` : ''}
                    </div>
                </div>
                <div class="card-actions">
                    <button class="mini-btn2" type="button" data-customer-act="edit">✏️ Editar</button>
                    <button class="mini-btn2" type="button" data-customer-act="toggle">${c.active === false ? 'Reactivar' : 'Desactivar'}</button>
                    ${state.isAdmin ? `<button class="mini-btn2 danger-soft" type="button" data-customer-act="delete">Eliminar</button>` : ''}
                </div>
            </div>`;
        }).join('');
    }

    function openCustomerSheet(customer) {
        $('customerForm').reset();
        const msg = $('customerFormMsg');
        msg.textContent = '';
        msg.classList.remove('error');
        if (customer) {
            $('customerFormTitle').textContent = 'Editar cliente';
            $('customerId').value = customer.id;
            $('customerName').value = customer.name || '';
            $('customerPhone').value = customer.phone || '';
            $('customerAddress').value = customer.address || '';
            $('customerNotes').value = customer.notes || '';
        } else {
            $('customerFormTitle').textContent = 'Agregar cliente';
            $('customerId').value = '';
        }
        openSheet('customerSheet');
        setTimeout(() => { try { $('customerName').focus(); } catch (_) { } }, 260);
    }

    async function handleCustomerSubmit(e) {
        e.preventDefault();
        const msg = $('customerFormMsg');
        msg.classList.remove('error');
        msg.textContent = '';
        const id = $('customerId').value;
        const name = $('customerName').value.trim();
        if (!name) {
            msg.classList.add('error');
            msg.textContent = 'Escribí el nombre del cliente.';
            $('customerName').focus();
            return;
        }
        const payload = {
            name,
            phone: $('customerPhone').value.trim() || null,
            address: $('customerAddress').value.trim() || null,
            notes: $('customerNotes').value.trim() || null
        };
        const btn = $('btnSaveCustomer');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            if (id) {
                const { error } = await db.from('customers').update(payload).eq('id', id);
                if (error) throw error;
            } else {
                const { error } = await db.from('customers').insert(payload);
                if (error) throw error;
            }
            await loadCustomers();
            renderCustomers();
            if (id && norm($('cartCustomer').value) === norm(name)) {
                $('cartCustomer').value = name;
                if (payload.phone) $('cartPhone').value = payload.phone;
                syncCartCustomerUI();
            }
            closeSheets();
            toast(id ? 'Cliente actualizado' : 'Cliente agregado', 'ok');
        } catch (err) {
            console.error(err);
            msg.classList.add('error');
            msg.textContent = 'No se pudo guardar: ' + errText(err);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function toggleCustomer(c) {
        const makeActive = c.active === false;
        const { error } = await db.from('customers').update({ active: makeActive }).eq('id', c.id);
        if (error) throw error;
        await loadCustomers();
        renderCustomers();
        toast(makeActive ? 'Cliente reactivado' : 'Cliente desactivado', 'ok');
    }

    async function deleteCustomer(c) {
        if (!confirm(`¿Eliminar a ${c.name}? Solo se puede si no tiene pedidos asociados.`)) return;
        const { error } = await db.from('customers').delete().eq('id', c.id);
        if (error) {
            if (error.code === '23503') toast('No se puede eliminar: tiene pedidos asociados. Podés desactivarlo.', 'err', 5000);
            else toast('No se pudo eliminar: ' + errText(error), 'err', 5000);
            return;
        }
        await loadCustomers();
        renderCustomers();
        toast('Cliente eliminado', 'ok');
    }

    /* ==================== HISTORIAL ==================== */
    function prepareHistory() {
        const sel = $('historyCustomer');
        const current = sel.value;
        const list = state.customers.slice().sort((a, b) => byName(a.name, b.name));
        sel.innerHTML = `<option value="">Todos los clientes</option>` + list.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.active === false ? ' (inactivo)' : ''}</option>`).join('');
        if (current && list.some(c => c.id === current)) sel.value = current;
        if (!$('historyFrom').value) $('historyFrom').value = addDaysISO(todayISO(), -30);
        if (!$('historyTo').value) $('historyTo').value = todayISO();
    }

    function historyRange() {
        const from = $('historyFrom').value;
        const to = $('historyTo').value;
        if (!from || !to) { toast('Elegí las fechas "desde" y "hasta".', 'err'); return null; }
        if (from > to) { toast('La fecha "desde" no puede ser posterior a "hasta".', 'err'); return null; }
        return { from, to };
    }

    async function runHistorySearch() {
        const r = historyRange();
        if (!r) return;
        const box = $('historyResult');
        box.innerHTML = `<div class="empty-inline">Buscando pedidos…</div>`;
        try {
            let query = db.from('orders')
                .select('id,order_number,customer_id,customer_name,status,notes,total,delivery_date,created_at,order_items(product_name,flavor,quantity,unit_price,subtotal,category)')
                .gte('created_at', r.from + 'T00:00:00-03:00')
                .lte('created_at', r.to + 'T23:59:59.999-03:00')
                .order('created_at', { ascending: false })
                .limit(500);
            const cust = $('historyCustomer').value;
            if (cust) query = query.eq('customer_id', cust);
            const st = $('historyStatus').value;
            if (st) query = query.eq('status', st);
            const { data, error } = await query;
            if (error) throw error;
            const rows = data || [];
            if (!rows.length) {
                box.innerHTML = `<div class="empty-inline">No hay pedidos en ese período con esos filtros.</div>`;
                return;
            }
            const totalVal = round2(rows.filter(o => o.status !== 'cancelado').reduce((s, o) => s + Number(o.total || 0), 0));
            let h = `<div class="sales-head"><h3>Pedidos del ${esc(dateFmt(r.from))} al ${esc(dateFmt(r.to))}</h3><span class="sales-total">${rows.length} pedido${rows.length === 1 ? '' : 's'} · $${money(totalVal)}</span></div>`;
            h += `<div class="table-wrap"><table class="data-table"><thead><tr><th>N°</th><th>Fecha</th><th>Cliente</th><th>Estado</th><th>Detalle</th><th class="num">Total</th></tr></thead><tbody>`;
            rows.forEach(o => {
                const stMeta = STATUS[o.status] || { label: o.status, cls: '' };
                const items = (o.order_items || []).map(it => `<div class="cat">${esc(fmtQty(it.quantity))} × ${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''}</div>`).join('');
                h += `<tr>
                    <td><b>#${esc(o.order_number)}</b></td>
                    <td style="white-space:nowrap">${esc(dateTimeFmt(o.created_at))}</td>
                    <td>${esc(o.customer_name || '')}</td>
                    <td><span class="pill ${stMeta.cls}">${esc(stMeta.label)}</span></td>
                    <td>${items || '<span class="cat">—</span>'}${o.notes ? `<div class="cat">📝 ${esc(o.notes)}</div>` : ''}</td>
                    <td class="num"><b>$${money(o.total)}</b></td>
                </tr>`;
            });
            h += `</tbody></table></div>`;
            box.innerHTML = h;
        } catch (e) {
            console.error(e);
            box.innerHTML = `<div class="empty-inline" style="color:#ffb3b5">No se pudo buscar: ${esc(errText(e))}</div>`;
        }
    }

    async function runSalesReport() {
        const r = historyRange();
        if (!r) return;
        const box = $('salesResult');
        box.innerHTML = `<div class="empty-inline">Calculando ventas entregadas…</div>`;
        try {
            const cust = $('historyCustomer').value;
            const { data, error } = await db.rpc('lf_sales_report', {
                p_from: r.from, p_to: r.to, p_customer: cust || null, p_product: null
            });
            if (error) throw error;
            const rows = data || [];
            const title = `Ventas entregadas del ${dateFmt(r.from)} al ${dateFmt(r.to)}`;
            if (!rows.length) {
                box.innerHTML = `<div class="sales-head"><h3>${esc(title)}</h3></div><div class="empty-inline">No hay pedidos entregados en ese período${cust ? ' para ese cliente' : ''}.</div>`;
                return;
            }
            const totalVal = round2(rows.reduce((s, x) => s + Number(x.total || 0), 0));
            let h = `<div class="sales-head"><h3>${esc(title)}</h3><span class="sales-total">Total $${money(totalVal)}</span></div>`;
            h += `<div class="table-wrap"><table class="data-table"><thead><tr><th>Categoría</th><th>Producto</th><th>Sabor</th><th class="num">Cantidad</th><th class="num">Total</th></tr></thead><tbody>`;
            const ordered = rows.slice().sort((a, b) => ((Number(categorySortIndex(a.category)) - Number(categorySortIndex(b.category))) || byName(a.product_name, b.product_name) || byName(a.flavor || '', b.flavor || '')));
            ordered.forEach(x => {
                h += `<tr>
                    <td class="cat">${esc(x.category || '')}</td>
                    <td>${esc(x.product_name || '')}</td>
                    <td class="cat">${esc(x.flavor || '—')}</td>
                    <td class="num">${fmtQty(x.cantidad)}</td>
                    <td class="num"><b>$${money(x.total)}</b></td>
                </tr>`;
            });
            h += `</tbody></table></div>`;
            box.innerHTML = h;
        } catch (e) {
            console.error(e);
            box.innerHTML = `<div class="empty-inline" style="color:#ffb3b5">No se pudo calcular el reporte: ${esc(errText(e))}</div>`;
        }
    }

    /* ==================== CATÁLOGO (ADMIN) ==================== */
    function renderCatalog() {
        if (!state.isAdmin) return;
        const q = norm($('catalogSearch').value);
        const filter = $('catalogFilter').value || state.catalogFilter;
        state.catalogFilter = filter;

        const list = state.products
            .filter(p => filter === 'all' ? true : filter === 'inactive' ? !p.active : p.active)
            .filter(p => !q || norm(p.name).includes(q) || norm(p.category).includes(q));

        $('catalogList').innerHTML = list.length ? list.map(p => `
            <div class="catalog-row" data-product-id="${esc(p.id)}">
                ${p.image
                    ? `<img class="catalog-thumb" src="${esc(CONFIG.IMG_BASE + p.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`
                    : `<div class="catalog-thumb ph">🧀</div>`}
                <div class="cr-main">
                    <strong>${esc(p.name)} ${p.active ? '' : '<span class="pill bad">Inactivo</span>'}</strong>
                    <small>${esc(p.category)} · ${p.has_flavors ? 'con sabores' : 'sin sabores'}${p.active ? '' : ' · oculto en Pedidos'}</small>
                </div>
                <div class="cr-right">
                    <span class="cr-price ${p.price == null ? 'noprice' : ''}">${p.price == null ? 'Sin precio' : '$' + money(p.price) + (isKiloProduct(p) ? ' / kg' : '')}</span>
                    <div class="cr-actions">
                        <button class="mini-btn2" type="button" data-product-act="edit" data-pid="${esc(p.id)}">✏️ Editar</button>
                        <button class="mini-btn2 ${p.active ? 'danger-soft' : ''}" type="button" data-product-act="toggle" data-pid="${esc(p.id)}">${p.active ? 'Ocultar' : 'Activar'}</button>
                    </div>
                </div>
            </div>`).join('') : `<div class="empty-inline">${q ? 'No hay productos que coincidan con la búsqueda.' : 'No hay productos en este filtro.'}</div>`;

        const cats = state.categories.slice().sort((a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0)) || byName(a.name, b.name));
        $('catalogCategories').innerHTML = cats.map(c => `
            <span class="tag ${c.active ? '' : 'off'}">
                ${esc(c.name)}
                <button type="button" data-category-toggle="${esc(c.id)}">${c.active ? 'Ocultar' : 'Activar'}</button>
                <button type="button" data-category-delete="${esc(c.id)}" title="Eliminar categoría">✕</button>
            </span>`).join('') || '<span class="hint">Sin categorías.</span>';

        const flavs = state.flavors.slice().sort((a, b) => (flavorIndex(a.name) - flavorIndex(b.name)) || byName(a.name, b.name));
        $('catalogFlavors').innerHTML = flavs.map(f => `
            <span class="tag ${f.active ? '' : 'off'}">
                ${esc(f.name)}
                <button type="button" data-flavor-toggle="${esc(f.id)}">${f.active ? 'Ocultar' : 'Activar'}</button>
                <button type="button" data-flavor-delete="${esc(f.id)}" title="Eliminar sabor">✕</button>
            </span>`).join('') || '<span class="hint">Sin sabores.</span>';
    }

    async function refreshCatalogUI() {
        await loadCatalog();
        renderPOS();
        renderCatalog();
        populateExtraProductSelect();
        if (state.flavorBaseId && $('flavorsSheet').classList.contains('open')) renderFlavors();
    }

    function openProductSheet(product) {
        $('productForm').reset();
        const msg = $('productFormMsg');
        msg.textContent = '';
        msg.classList.remove('error');

        const cats = state.categories.slice().sort((a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0)) || byName(a.name, b.name));
        $('productCategory').innerHTML = cats.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.active ? '' : ' (inactiva)'}</option>`).join('');

        const unitSel = $('productUnit');
        const units = ['unidad', 'kg', 'bolsa', 'bandeja', 'litro'];
        if (product && product.unit && !units.includes(product.unit)) units.push(product.unit);
        unitSel.innerHTML = units.map(u => `<option value="${esc(u)}">${u === 'kg' ? 'Kg (precio por kilo)' : u.charAt(0).toUpperCase() + u.slice(1)}</option>`).join('');

        if (product) {
            $('productFormTitle').textContent = 'Editar producto';
            $('productId').value = product.id;
            $('productName').value = product.name || '';
            $('productCategory').value = product.category_id;
            $('productPrice').value = product.price == null ? '' : product.price;
            $('productUnit').value = product.unit || 'unidad';
            $('productImage').value = product.image || '';
            $('productHasFlavors').checked = !!product.has_flavors;
        } else {
            $('productFormTitle').textContent = 'Agregar producto';
            $('productId').value = '';
            $('productUnit').value = 'unidad';
        }
        openSheet('productSheet');
        setTimeout(() => { try { $('productName').focus(); } catch (_) { } }, 260);
    }

    async function handleProductSubmit(e) {
        e.preventDefault();
        const msg = $('productFormMsg');
        msg.classList.remove('error');
        msg.textContent = '';
        const id = $('productId').value;
        const name = $('productName').value.trim();
        const categoryId = $('productCategory').value;
        const priceRaw = $('productPrice').value.trim();
        if (!name) { msg.classList.add('error'); msg.textContent = 'Escribí el nombre del producto.'; return; }
        if (!categoryId) { msg.classList.add('error'); msg.textContent = 'Elegí una categoría.'; return; }
        let price = null;
        if (priceRaw !== '') {
            price = Number(priceRaw.replace(',', '.'));
            if (!isFinite(price) || price < 0) { msg.classList.add('error'); msg.textContent = 'El precio no es válido.'; return; }
        }
        const payload = {
            name,
            category_id: categoryId,
            price,
            unit: $('productUnit').value || 'unidad',
            image: $('productImage').value.trim().toLowerCase() || null,
            has_flavors: $('productHasFlavors').checked,
            active: true
        };
        const btn = $('btnSaveProduct');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            let error;
            if (id) ({ error } = await db.from('products').update(payload).eq('id', id));
            else ({ error } = await db.from('products').insert(payload));
            if (error) throw error;
            await refreshCatalogUI();
            closeSheets();
            toast(id ? 'Producto actualizado' : 'Producto agregado', 'ok');
        } catch (err) {
            console.error(err);
            msg.classList.add('error');
            if (err && err.code === '23505') msg.textContent = 'Ya existe un producto con ese nombre.';
            else msg.textContent = 'No se pudo guardar: ' + errText(err);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function toggleProduct(pid) {
        const p = productById(pid);
        if (!p) return;
        const { error } = await db.from('products').update({ active: !p.active }).eq('id', pid);
        if (error) throw error;
        await refreshCatalogUI();
        toast(!p.active ? 'Producto visible en Pedidos' : 'Producto oculto en Pedidos', 'ok');
    }

    async function addCategory() {
        const input = $('newCategoryName');
        const name = input.value.trim();
        if (!name) { toast('Escribí el nombre de la categoría.', 'err'); return; }
        if (state.categories.some(c => norm(c.name) === norm(name))) { toast('Esa categoría ya existe.', 'err'); return; }
        const maxSort = state.categories.reduce((m, c) => Math.max(m, Number(c.sort) || 0), 0);
        const { error } = await db.from('categories').insert({ name, sort: maxSort + 1, active: true });
        if (error) throw error;
        input.value = '';
        await refreshCatalogUI();
        toast('Categoría agregada', 'ok');
    }

    async function toggleCategory(id) {
        const c = state.categories.find(x => x.id === id);
        if (!c) return;
        const { error } = await db.from('categories').update({ active: !c.active }).eq('id', id);
        if (error) throw error;
        await refreshCatalogUI();
        toast(!c.active ? 'Categoría visible' : 'Categoría oculta', 'ok');
    }

    async function deleteCategory(id) {
        const c = state.categories.find(x => x.id === id);
        if (!c) return;
        if (!confirm(`¿Eliminar la categoría "${c.name}"? Solo se puede si no tiene productos.`)) return;
        const { error } = await db.from('categories').delete().eq('id', id);
        if (error) {
            if (error.code === '23503') toast('No se puede eliminar: tiene productos asociados.', 'err', 4500);
            else toast('No se pudo eliminar: ' + errText(error), 'err', 4500);
            return;
        }
        await refreshCatalogUI();
        toast('Categoría eliminada', 'ok');
    }

    async function addFlavor() {
        const input = $('newFlavorName');
        const name = input.value.trim();
        if (!name) { toast('Escribí el nombre del sabor.', 'err'); return; }
        if (state.flavors.some(f => norm(f.name) === norm(name))) { toast('Ese sabor ya existe.', 'err'); return; }
        const { error } = await db.from('flavors').insert({ name, active: true });
        if (error) throw error;
        input.value = '';
        await refreshCatalogUI();
        toast('Sabor agregado', 'ok');
    }

    async function toggleFlavor(id) {
        const f = state.flavors.find(x => x.id === id);
        if (!f) return;
        const { error } = await db.from('flavors').update({ active: !f.active }).eq('id', id);
        if (error) throw error;
        await refreshCatalogUI();
        toast(!f.active ? 'Sabor visible' : 'Sabor oculto', 'ok');
    }

    async function deleteFlavor(id) {
        const f = state.flavors.find(x => x.id === id);
        if (!f) return;
        if (!confirm(`¿Eliminar el sabor "${f.name}"? Los pedidos viejos no se modifican.`)) return;
        const { error } = await db.from('flavors').delete().eq('id', id);
        if (error) { toast('No se pudo eliminar: ' + errText(error), 'err', 4500); return; }
        await refreshCatalogUI();
        toast('Sabor eliminado', 'ok');
    }


    /* ==================== PRODUCCIÓN ==================== */
    function prodSum(arr) { return arr.reduce((s, n) => s + (Number(n) || 0), 0); }

    function prodDatos() {
        const disp = state.prod.tachos * POR_TACHO;
        const chicos = prodSum(state.prod.sabores);
        const nG = prodSum(state.prod.grandes);
        const g = nG * CHICOS_POR_GRANDE;
        const nM = prodSum(state.prod.medianos);
        const m = nM * CHICOS_POR_MEDIANO;
        const nB = prodSum(state.prod.barras);
        const b = nB * CHICOS_POR_BARRA;
        return { disp, chicos, nM, m, nG, g, nB, b, resta: disp - chicos - m - g - b };
    }

    function prodVacia(d) { return d.chicos === 0 && d.nM === 0 && d.nG === 0 && d.nB === 0; }

    function prodCtl(el, getter, setter) {
        el.innerHTML = '<button type="button" aria-label="Restar">−</button><input type="number" inputmode="numeric" min="0"><button type="button" aria-label="Sumar">+</button>';
        const minus = el.children[0], inp = el.children[1], plus = el.children[2];
        inp.value = getter();
        const apply = v => {
            const n = Math.max(0, Math.round(Number(v) || 0));
            setter(n);
            inp.value = n;
            prodCalc();
        };
        minus.addEventListener('click', () => apply(getter() - 1));
        plus.addEventListener('click', () => apply(getter() + 1));
        inp.addEventListener('input', () => {
            const n = Math.max(0, parseInt(inp.value, 10) || 0);
            setter(n);
            prodCalc();
        });
        inp.addEventListener('focus', () => inp.select());
    }

    function renderProdControls() {
        prodCtl($('ctl-tachos'), () => state.prod.tachos, n => { state.prod.tachos = n; });
        const build = (boxId, labels, getArr) => {
            const box = $(boxId);
            if (!box) return;
            box.innerHTML = '';
            labels.forEach((label, idx) => {
                const row = document.createElement('div');
                row.className = 'prow';
                row.innerHTML = `<div class="lbl">${esc(label)}</div><div class="pctl"></div>`;
                box.appendChild(row);
                prodCtl(row.querySelector('.pctl'), () => getArr()[idx], n => { getArr()[idx] = n; });
            });
        };
        build('pSabores', SABORES, () => state.prod.sabores);
        build('pGrandes', SABORES_GRANDES, () => state.prod.grandes);
        build('pMedianos', SABORES, () => state.prod.medianos);
        build('pBarras', SABORES_BARRAS, () => state.prod.barras);
    }

    function initProductionUI() {
        $('prodDate').value = state.prodDate || todayISO();
        renderProdControls();
        prodCalc();
        updateProdDateLabel();
    }

    function prodCalc() {
        const d = prodDatos();
        const set = (id, val) => { const el = $(id); if (el) el.textContent = fmtQty(val); };
        set('pDisponibles', d.disp);
        set('pTotalChicos', d.chicos);
        set('pTotalGrandes', d.nG);
        set('pTotalMedianos', d.nM);
        set('pTotalBarras', d.nB);
        set('c-disp', d.disp);
        set('c-chicos', d.chicos);
        set('c-grandes', d.g);
        set('c-medianos', d.m);
        set('c-barras', d.b);
        const r = $('pResultado');
        if (!r) return;
        if (d.resta >= 0) {
            r.className = 'res ok';
            r.textContent = `Quedan ${fmtQty(d.resta)} quesos chicos sin asignar`;
        } else {
            r.className = 'res mal';
            r.textContent = `Faltan ${fmtQty(Math.abs(d.resta))} quesos chicos`;
        }
    }

    function updateProdDateLabel() {
        const el = $('prodDateLabel');
        if (!el) return;
        const date = $('prodDate').value || state.prodDate || todayISO();
        el.textContent = dateLong(date) + (state.prodDay ? ' · con producción guardada' : ' · sin producción guardada');
    }

    function userNotesFromDay(notes) {
        let tachos = 0;
        const out = [];
        String(notes || '').split(/\r?\n/).forEach(line => {
            const m = line.match(/^\s*Tachos:\s*(\d+)\s*$/i);
            if (m) tachos = parseInt(m[1], 10) || 0;
            else out.push(line);
        });
        return { tachos, notes: out.join('\n').trim() };
    }

    function buildProdNotes() {
        const userNotes = $('prodNotes').value.trim();
        const base = `Tachos: ${state.prod.tachos || 0}`;
        return userNotes ? base + '\n' + userNotes : base;
    }

    function resetProdFromDay(day, items) {
        state.prod.tachos = 0;
        state.prod.sabores = SABORES.map(() => 0);
        state.prod.medianos = SABORES.map(() => 0);
        state.prod.grandes = SABORES_GRANDES.map(() => 0);
        state.prod.barras = SABORES_BARRAS.map(() => 0);

        const notesInfo = userNotesFromDay(day ? day.notes : '');
        state.prod.tachos = notesInfo.tachos;
        $('prodNotes').value = notesInfo.notes;

        (items || []).filter(it => it.source === 'calculadora').forEach(it => {
            const fname = it.flavor || 'Natural';
            const label = PROD_FLAVOR_LABEL[fname] || fname;
            const pn = norm(it.product_name);
            const q = Number(it.quantity) || 0;
            if (pn === norm(PROD_ROLES.chicos.product)) {
                const i = SABORES.indexOf(label);
                if (i >= 0) state.prod.sabores[i] += q;
            } else if (pn === norm(PROD_ROLES.medianos.product)) {
                const i = SABORES.indexOf(label);
                if (i >= 0) state.prod.medianos[i] += q;
            } else if (pn === norm(PROD_ROLES.grandes.product)) {
                const i = SABORES_GRANDES.indexOf(label);
                if (i >= 0) state.prod.grandes[i] += q;
            } else if (pn === norm(PROD_ROLES.barras.product)) {
                const i = SABORES_BARRAS.indexOf(label);
                if (i >= 0) state.prod.barras[i] += q;
            }
        });
    }

    function calcItemsFromState() {
        const dbFlavor = label => PROD_FLAVOR_DB[label] || label;
        const items = [];
        const add = (roleKey, label, qty) => {
            if (!(qty > 0)) return;
            const role = PROD_ROLES[roleKey];
            const prod = state.products.find(p => norm(p.name) === norm(role.product));
            items.push({
                product_id: prod ? prod.id : null,
                product_name: role.product,
                category: prod ? prod.category : 'Quesos',
                flavor: dbFlavor(label),
                quantity: Number(qty),
                unit: role.unit,
                source: 'calculadora'
            });
        };
        SABORES.forEach((label, i) => {
            add('chicos', label, state.prod.sabores[i]);
            add('medianos', label, state.prod.medianos[i]);
        });
        SABORES_GRANDES.forEach((label, i) => add('grandes', label, state.prod.grandes[i]));
        SABORES_BARRAS.forEach((label, i) => add('barras', label, state.prod.barras[i]));
        return items;
    }

    function prodItemSelect() {
        return db.from('production_items').select('id,product_id,product_name,category,flavor,quantity,unit,done,source')
            .order('source', { ascending: false })
            .order('product_name', { ascending: true })
            .order('flavor', { ascending: true });
    }

    async function loadProductionDay(date) {
        state.prodDate = date;
        const { data: day, error } = await db.from('production_days')
            .select('id,production_date,notes,created_by,created_at')
            .eq('production_date', date)
            .maybeSingle();
        if (error) throw error;
        let items = [];
        if (day) {
            const r = await prodItemSelect().eq('production_day_id', day.id);
            if (r.error) throw r.error;
            items = r.data || [];
        }
        state.prodDay = day || null;
        state.prodItems = items;
        resetProdFromDay(day, items);
        renderProdControls();
        prodCalc();
        renderProdLoaded();
        updateProdDateLabel();
    }

    async function refreshProdItemsOnly() {
        if (!state.prodDay) {
            state.prodItems = [];
            renderProdLoaded();
            return;
        }
        const r = await prodItemSelect().eq('production_day_id', state.prodDay.id);
        if (r.error) throw r.error;
        state.prodItems = r.data || [];
        renderProdLoaded();
    }

    function renderProdLoaded() {
        const box = $('prodLoadedList');
        if (!box) return;
        const day = state.prodDay;
        const items = state.prodItems || [];
        if (!day) {
            box.className = 'empty show';
            box.textContent = 'No hay producción guardada para esta fecha.';
            return;
        }
        const notesInfo = userNotesFromDay(day.notes || '');
        let h = '';
        if (notesInfo.tachos) {
            h += `<div class="noticebox" style="margin-bottom:10px">🥛 <b>Tachos: ${notesInfo.tachos}</b> · rinden ${notesInfo.tachos * POR_TACHO} quesos chicos</div>`;
        }
        if (notesInfo.notes) h += `<div class="order-note" style="margin-bottom:10px">📝 ${esc(notesInfo.notes)}</div>`;
        if (!items.length) {
            box.className = '';
            box.innerHTML = h + `<div class="empty-inline">Sin elaboraciones cargadas para esta fecha.</div>`;
            return;
        }
        h += items.map(it => {
            const q = Number(it.quantity) || 0;
            const src = it.source === 'calculadora'
                ? '<span class="src-pill calc">Calculadora</span>'
                : '<span class="src-pill">Manual</span>';
            return `
            <div class="prod-item ${it.done ? 'done' : ''}" data-prod-item-id="${esc(it.id)}">
                <div class="pi-main">
                    <strong>${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''}</strong>
                    <small>${fmtQty(q)} ${esc(it.unit || 'unidades')} · ${esc(it.category || '')} ${src}</small>
                </div>
                <div class="pi-side">
                    <label class="done-label"><input type="checkbox" data-prod-done ${it.done ? 'checked' : ''}> Hecho</label>
                    <button class="del-btn" type="button" data-prod-del title="Quitar de la producción" aria-label="Quitar">✕</button>
                </div>
            </div>`;
        }).join('');
        box.className = '';
        box.innerHTML = h;
    }

    async function saveProduction() {
        const d = prodDatos();
        if (prodVacia(d) && !(state.prod.tachos > 0)) {
            toast('Cargá la producción antes de guardar.', 'err');
            return;
        }
        const date = $('prodDate').value || state.prodDate || todayISO();
        const btn = $('btnSaveProduction');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            const notes = buildProdNotes();
            const { data: day, error: upErr } = await db.from('production_days')
                .upsert({ production_date: date, notes, created_by: state.user.id }, { onConflict: 'production_date' })
                .select('id,production_date,notes,created_by,created_at')
                .single();
            if (upErr) throw upErr;
            const doneKeys = new Set((state.prodItems || [])
                .filter(it => it.source === 'calculadora' && it.done === true)
                .map(it => [it.product_name, it.flavor || '', Number(it.quantity), it.unit || 'unidades'].join('|')));
            const { error: delErr } = await db.from('production_items')
                .delete().eq('production_day_id', day.id).eq('source', 'calculadora');
            if (delErr) throw delErr;
            const items = calcItemsFromState();
            if (items.length) {
                const rows = items.map(it => Object.assign({ production_day_id: day.id, done: false }, it, {
                    done: doneKeys.has([it.product_name, it.flavor || '', Number(it.quantity), it.unit || 'unidades'].join('|'))
                }));
                const { error: insErr } = await db.from('production_items').insert(rows);
                if (insErr) throw insErr;
            }
            await loadProductionDay(date);
            toast('Producción guardada ✅', 'ok');
        } catch (e) {
            console.error(e);
            toast('No se pudo guardar la producción: ' + errText(e), 'err', 5500);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function ensureProdDay() {
        if (state.prodDay) return state.prodDay;
        const date = $('prodDate').value || state.prodDate || todayISO();
        const { data, error } = await db.from('production_days')
            .upsert({ production_date: date, notes: buildProdNotes(), created_by: state.user.id }, { onConflict: 'production_date' })
            .select('id,production_date,notes,created_by,created_at')
            .single();
        if (error) throw error;
        state.prodDay = data;
        return data;
    }

    const EXTRA_UNITS = [['unidades', 'Unidades'], ['kg', 'Kg'], ['litros', 'Litros'], ['bolsas', 'Bolsas'], ['bandejas', 'Bandejas']];

    function renderExtraFlavorChips() {
        const box = $('extraFlavor');
        const field = $('extraFlavorField');
        if (!box || !field) return;
        const p = productById($('extraProduct').value);
        const flavs = activeFlavors();
        if (!p || !p.has_flavors || !flavs.length) {
            field.classList.add('hidden');
            box.innerHTML = '';
            state.extraFlavor = '';
            return;
        }
        if (!flavs.some(f => f.name === state.extraFlavor)) {
            state.extraFlavor = flavs.some(f => f.name === 'Natural') ? 'Natural' : flavs[0].name;
        }
        field.classList.remove('hidden');
        box.innerHTML = flavs.map(f =>
            `<button type="button" class="pick-chip ${f.name === state.extraFlavor ? 'active' : ''}" data-extra-flavor="${esc(f.name)}">${esc(f.name)}</button>`
        ).join('');
    }

    function renderExtraUnitChips() {
        const box = $('extraUnit');
        if (!box) return;
        if (!EXTRA_UNITS.some(u => u[0] === state.extraUnit)) state.extraUnit = 'unidades';
        box.innerHTML = EXTRA_UNITS.map(([value, label]) =>
            `<button type="button" class="pick-chip ${value === state.extraUnit ? 'active' : ''}" data-extra-unit="${value}">${label}</button>`
        ).join('');
    }

    function populateExtraProductSelect() {
        const sel = $('extraProduct');
        if (!sel) return;
        const current = sel.value;
        const prods = state.products.filter(p => p.active);
        sel.innerHTML = `<option value="">Elegí un producto…</option>` +
            prods.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${isKiloProduct(p) ? ' (kg)' : ''}</option>`).join('');
        if (current && prods.some(p => p.id === current)) sel.value = current;
        renderExtraFlavorChips();
        renderExtraUnitChips();
    }

    function handleExtraProductChange() {
        const p = productById($('extraProduct').value);
        if (p) {
            const map = { kg: 'kg', litro: 'litros', bolsa: 'bolsas', bandeja: 'bandejas', unidad: 'unidades' };
            state.extraUnit = map[String(p.unit || 'unidad').toLowerCase()] || 'unidades';
        }
        renderExtraFlavorChips();
        renderExtraUnitChips();
    }

    function openExtraSheet() {
        populateExtraProductSelect();
        openSheet('extraSheet');
    }

    function stepExtraQty(delta) {
        const inp = $('extraQty');
        if (!inp) return;
        const cur = Number(String(inp.value).replace(',', '.'));
        const base = isFinite(cur) && cur > 0 ? cur : 0;
        const next = Math.round((base + delta) * 100) / 100;
        inp.value = next < 0.01 ? 0.01 : next;
    }

    async function addExtraProduction() {
        const p = productById($('extraProduct').value);
        if (!p) { toast('Elegí un producto.', 'err'); return; }
        const qty = Number(String($('extraQty').value).replace(',', '.'));
        if (!isFinite(qty) || qty <= 0) { toast('Ingresá una cantidad válida.', 'err'); return; }
        let flavor = null;
        if (p.has_flavors) {
            flavor = state.extraFlavor || '';
            if (!flavor) { toast('Elegí un sabor.', 'err'); return; }
        }
        const unit = state.extraUnit || 'unidades';
        const btn = $('btnAddExtra');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Agregando…';
        try {
            const day = await ensureProdDay();
            const { error } = await db.from('production_items').insert({
                production_day_id: day.id,
                product_id: p.id,
                product_name: p.name,
                category: p.category,
                flavor,
                quantity: qty,
                unit,
                done: false,
                source: 'manual'
            });
            if (error) throw error;
            await refreshProdItemsOnly();
            $('extraQty').value = '1';
            updateProdDateLabel();
            closeSheets();
            toast('Elaboración agregada ✅', 'ok');
        } catch (e) {
            console.error(e);
            toast('No se pudo agregar: ' + errText(e), 'err', 5500);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function toggleProdDone(id, done) {
        const { error } = await db.from('production_items').update({ done }).eq('id', id);
        if (error) throw error;
        const it = state.prodItems.find(x => x.id === id);
        if (it) it.done = done;
        renderProdLoaded();
    }

    async function deleteProdItem(id) {
        const it = state.prodItems.find(x => x.id === id);
        if (!it) return;
        if (!confirm(`¿Quitar "${it.product_name}${it.flavor ? ' · ' + it.flavor : ''}" de la producción?`)) return;
        const { error } = await db.from('production_items').delete().eq('id', id);
        if (error) throw error;
        if (it.source === 'calculadora') {
            await loadProductionDay(state.prodDate);
        } else {
            await refreshProdItemsOnly();
        }
        toast('Elaboración quitada', 'ok');
    }

    function clearProductionInputs() {
        if (!confirm('¿Limpiar toda la producción?')) return;
        state.prod.tachos = 0;
        state.prod.sabores = SABORES.map(() => 0);
        state.prod.medianos = SABORES.map(() => 0);
        state.prod.grandes = SABORES_GRANDES.map(() => 0);
        state.prod.barras = SABORES_BARRAS.map(() => 0);
        $('prodNotes').value = '';
        renderProdControls();
        prodCalc();
    }

    async function printProduction() {
        const d = prodDatos();
        const manual = (state.prodItems || []).filter(it => it.source !== 'calculadora' && it.done !== true);
        if (prodVacia(d) && !(state.prod.tachos > 0) && !manual.length) {
            toast('Cargá la producción antes de imprimir.', 'err');
            return;
        }
        const date = $('prodDate').value || state.prodDate || todayISO();
        const rows = [];
        rows.push({ nombre: 'Tachos', cantidad: state.prod.tachos, categoria: 'TACHOS', num: true });
        rows.push({ nombre: 'Chicos salen', cantidad: d.disp, categoria: 'TACHOS', num: true });
        SABORES.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.sabores[i], categoria: 'QUESOS CHICOS', num: true }));
        rows.push({ nombre: 'Total chicos', cantidad: d.chicos, categoria: 'QUESOS CHICOS', num: true });
        SABORES.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.medianos[i], categoria: 'QUESOS MEDIANOS', num: true }));
        rows.push({ nombre: 'Total medianos', cantidad: d.nM, categoria: 'QUESOS MEDIANOS', num: true });
        SABORES_GRANDES.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.grandes[i], categoria: 'QUESOS GRANDES', num: true }));
        rows.push({ nombre: 'Total grandes', cantidad: d.nG, categoria: 'QUESOS GRANDES', num: true });
        SABORES_BARRAS.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.barras[i], categoria: 'BARRAS', num: true }));
        rows.push({ nombre: 'Total barras', cantidad: d.nB, categoria: 'BARRAS', num: true });

        // Manuales agrupados por categoría, al final.
        const manualGroups = new Map();
        manual.forEach(it => {
            const cat = String(it.category || CATEGORY_FALLBACK).toUpperCase();
            if (!manualGroups.has(cat)) manualGroups.set(cat, []);
            manualGroups.get(cat).push({ nombre: it.product_name + (it.flavor ? ' · ' + it.flavor : ''), cantidad: `${fmtQty(it.quantity)} ${it.unit || 'unidades'}`, categoria: cat, num: false });
        });

        const filtered = rows.filter(r => Number(r.cantidad) > 0);
        let h = `<div class="grande"><div style="text-align:center"><h2>LA FÁBRICA</h2><p>PRODUCCIÓN DEL DÍA</p><p>${esc(dateFmt(date))}</p></div>`;
        let last = '';
        const rowHtml = r => {
            if (last !== r.categoria) {
                if (last) h += `</table>`;
                h += `<div class="categoria-ticket">${esc(r.categoria)}</div><table>`;
                last = r.categoria;
            }
            h += `<tr><td>${esc(r.nombre)}</td><td>${r.num ? fmtQty(r.cantidad) : esc(r.cantidad)}</td></tr>`;
        };
        filtered.forEach(rowHtml);
        manualGroups.forEach((list, cat) => list.forEach(rowHtml));
        if (last) h += `</table>`;
        const userNotes = $('prodNotes').value.trim();
        h += `<div style="text-align:center;margin-top:12px">`;
        if (state.prod.tachos > 0 || !prodVacia(d)) {
            h += `<p>${d.resta >= 0 ? 'SOBRAN' : 'FALTAN'}: ${fmtQty(Math.abs(d.resta))} chicos</p>`;
        }
        if (userNotes) h += `<p><strong>NOTA:</strong><br>${esc(userNotes).replace(/\n/g, '<br>')}</p>`;
        h += `</div></div>`;
        try {
            const { error } = await db.rpc('lf_save_production_print', { p_date: date, p_ticket: h });
            if (error) throw error;
            const thermalItems = filtered.map(r => ({ nombre: r.nombre, precio: 0, cantidad: Number(r.cantidad) || 0, categoria: r.categoria }))
                .concat(Array.from(manualGroups.entries()).flatMap(([cat, list]) => list.map(r => ({
                    nombre: r.nombre, precio: 0, cantidad: Number((state.prodItems || []).find(it => (it.product_name + (it.flavor ? ' · ' + it.flavor : '')) === r.nombre)?.quantity) || 0,
                    categoria: cat
                }))));
            try {
                const result = await sendThermalTicket({ cliente: 'PRODUCCION', detalle: userNotes, total: 0, items: thermalItems });
                toast(`Producción del ${dateFmt(date)} enviada a la impresora térmica${result.numero ? ' · #' + result.numero : ''} ✅`, 'ok', 5000);
            } catch (thermalError) {
                console.error(thermalError);
                toast('No respondió la impresora automática. Se abrirá la impresión térmica del navegador.', 'warn', 6000);
                printHTML(h);
            }
            loadProductionPrintHistory().catch(() => {});
        } catch (e) {
            toast('No se pudo guardar el historial de impresión: ' + errText(e), 'err', 6000);
        }
    }

    async function loadProductionPrintHistory() {
        const section = $('view-historial');
        if (!section) return;
        let box = $('productionPrintHistory');
        if (!box) {
            box = document.createElement('div');
            box.id = 'productionPrintHistory';
            box.className = 'card';
            section.appendChild(box);
        }
        box.textContent = 'Cargando historial de producción…';
        const { data, error } = await db.from('production_print_history')
            .select('id,production_date,printed_at,snapshot')
            .order('printed_at', { ascending: false }).limit(100);
        if (error) {
            box.textContent = 'Historial de producción no disponible. Revisá la migración 10.';
            return;
        }
        box.innerHTML = '<h2>Historial de producción impresa</h2>';
        if (!data.length) { box.append('Todavía no hay impresiones guardadas.'); return; }
        data.forEach(row => {
            const details = document.createElement('details');
            const heading = document.createElement('summary');
            heading.textContent = dateFmt(row.production_date) + ' · ' +
                new Date(row.printed_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
            details.appendChild(heading);
            const body = document.createElement('div');
            const doc = new DOMParser().parseFromString(row.snapshot.ticket || '', 'text/html');
            doc.querySelectorAll('script,style').forEach(el => el.remove());
            doc.querySelectorAll('br').forEach(el => el.replaceWith('\\n'));
            doc.querySelectorAll('h2,p,tr,div').forEach(el => el.append('\\n'));
            body.style.whiteSpace = 'pre-wrap';
            body.textContent = doc.body.textContent.trim();
            details.appendChild(body);
            box.appendChild(details);
        });
    }

    async function handleCompareProduction() {
        const date = $('prodDate').value || state.prodDate || todayISO();
        openSheet('compareSheet');
        $('compareBody').innerHTML = '<div class="empty-inline">Comparando…</div>';
        try {
            const { data, error } = await db.rpc('lf_production_vs_orders', { p_date: date });
            if (error) throw error;
            const rows = data || [];
            if (!rows.length) {
                $('compareBody').innerHTML = `<div class="empty-inline">No hay pedidos pendientes ni producción cargada para el ${esc(dateFmt(date))}.</div>`;
                return;
            }
            const sorted = rows.slice().sort((a, b) =>
                ((Number(categorySortIndex(a.category)) - Number(categorySortIndex(b.category))) ||
                    byName(a.product_name, b.product_name) || byName(a.flavor || '', b.flavor || '')));
            let h = `<p class="hint" style="margin-bottom:10px">Pedidos <b>pendientes, confirmados o en preparación</b> con entrega hasta el ${esc(dateFmt(date))} comparados con lo producido ese día. Diferencia = producción − pedidos.</p>`;
            h += `<div class="table-wrap"><table class="data-table"><thead><tr><th>Producto</th><th>Sabor</th><th class="num">Pedidos</th><th class="num">A producir</th><th class="num">Diferencia</th></tr></thead><tbody>`;
            sorted.forEach(r => {
                const pedido = Number(r.pedido) || 0;
                const producido = Number(r.a_producir) || 0;
                const dif = Number(r.diferencia) || 0;
                const cls = dif < 0 ? 'diff-neg' : dif > 0 ? 'diff-pos' : 'diff-zero';
                const sign = dif > 0 ? '+' : '';
                h += `<tr>
                    <td><b>${esc(r.product_name || '')}</b><div class="cat">${esc(r.category || '')}</div></td>
                    <td>${esc(r.flavor || '—')}</td>
                    <td class="num">${fmtQty(pedido)}</td>
                    <td class="num">${fmtQty(producido)}</td>
                    <td class="num ${cls}">${sign}${fmtQty(dif)}</td>
                </tr>`;
            });
            h += `</tbody></table></div>
                <p class="hint" style="margin-top:10px"><span class="diff-pos">Verde</span>: se produce de más o no hay pedido pendiente · <span class="diff-neg">Rojo</span>: falta producción para los pedidos · <span class="diff-zero">Gris</span>: coincide.</p>`;
            $('compareBody').innerHTML = h;
        } catch (e) {
            console.error(e);
            $('compareBody').innerHTML = `<div class="empty-inline" style="color:#ffb3b5">No se pudo comparar: ${esc(errText(e))}</div>`;
        }
    }


    /* ==================== LECHE (LITROS BUSCADOS) ==================== */
    function populateMilkDairies() {
        const sel = $('milkDairy');
        if (!sel) return;
        const cur = sel.value;
        sel.innerHTML = `<option value="">Seleccionar tambo…</option>` +
            state.milkDairies.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('');
        if (cur && state.milkDairies.some(d => d.id === cur)) sel.value = cur;
    }

    function dairyNameFromEntry(x) {
        if (!x || !x.dairies) return 'Tambo';
        if (Array.isArray(x.dairies)) return (x.dairies[0] && x.dairies[0].name) || 'Tambo';
        return x.dairies.name || 'Tambo';
    }

    async function initMilkView() {
        await loadDairies();
        populateMilkDairies();
        if (!$('milkDate').value) $('milkDate').value = todayISO();
        if (!$('milkFilterDate').value) $('milkFilterDate').value = todayISO();
        await loadMilkEntries($('milkFilterDate').value || todayISO());
    }

    async function loadMilkEntries(date) {
        const { data, error } = await db.from('milk_collection_entries')
            .select('id,collection_date,liters,notes,receipt_path,recorded_at,dairies(name)')
            .eq('collection_date', date)
            .order('recorded_at', { ascending: false });
        if (error) throw error;
        state.milkEntries = data || [];
        renderMilkEntries();
    }

    function renderMilkEntries() {
        const entries = state.milkEntries || [];
        const total = entries.reduce((s, x) => s + (Number(x.liters) || 0), 0);
        $('milkTotal').textContent = fmtQty(total);

        // Totales por tambo.
        const grouped = new Map();
        entries.forEach(x => {
            const n = dairyNameFromEntry(x);
            grouped.set(n, (grouped.get(n) || 0) + (Number(x.liters) || 0));
        });
        if (!grouped.size) {
            $('milkByDairy').innerHTML = `<div class="empty-inline">Sin registros para esta fecha.</div>`;
        } else {
            $('milkByDairy').innerHTML = Array.from(grouped.entries())
                .sort((a, b) => byName(a[0], b[0]))
                .map(([name, liters]) => `
                    <div class="mini-item" style="cursor:default">
                        <div class="mi-main"><strong>${esc(name)}</strong></div>
                        <div class="mi-side">${fmtQty(liters)} L</div>
                    </div>`).join('');
        }

        if (!entries.length) {
            $('milkEntries').innerHTML = `<div class="empty-inline">No hay registros de leche para esta fecha.</div>`;
            return;
        }
        $('milkEntries').innerHTML = entries.map(x => `
            <div class="milk-entry" data-milk-id="${esc(x.id)}">
                <div class="me-main">
                    <strong>${esc(dairyNameFromEntry(x))} · ${fmtQty(x.liters)} L</strong>
                    <div class="meta">${esc(dateTimeFmt(x.recorded_at))}${x.notes ? ' · ' + esc(x.notes) : ''}</div>
                </div>
                <div class="me-side">
                    ${x.receipt_path ? `<button class="mini-btn2" type="button" data-open-receipt="${esc(x.receipt_path)}">📎 Ver remito</button>` : ''}
                    ${state.isAdmin ? `<button class="mini-btn2 danger-soft" type="button" data-delete-milk="${esc(x.id)}">Eliminar</button>` : ''}
                </div>
            </div>`).join('');
    }

    async function handleMilkSubmit(e) {
        e.preventDefault();
        const dairy = $('milkDairy').value;
        const liters = Number(String($('milkLiters').value).replace(',', '.'));
        const date = $('milkDate').value;
        const file = $('milkReceipt').files && $('milkReceipt').files[0];
        const notes = $('milkNotes').value.trim();
        if (!dairy) { toast('Elegí un tambo.', 'err'); return; }
        if (!isFinite(liters) || liters <= 0) { toast('Ingresá litros válidos.', 'err'); return; }
        if (!date) { toast('Elegí la fecha del viaje.', 'err'); return; }
        if (file) {
            const okTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
            if (file.size > 10 * 1024 * 1024 || !okTypes.includes(file.type)) {
                toast('El remito debe ser JPG, PNG, WEBP o PDF y pesar hasta 10 MB.', 'err', 5000);
                return;
            }
        }
        const btn = $('btnSaveMilk');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        let path = null;
        try {
            if (file) {
                const ext = (String(file.name).split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
                path = state.user.id + '/' + uuid() + '.' + ext;
                const up = await db.storage.from('milk-remittances').upload(path, file, { contentType: file.type, upsert: false });
                if (up.error) throw up.error;
            }
            const { error } = await db.from('milk_collection_entries').insert({
                dairy_id: dairy,
                collection_date: date,
                liters,
                notes: notes || null,
                receipt_path: path,
                created_by: state.user.id
            });
            if (error) {
                if (path) { try { await db.storage.from('milk-remittances').remove([path]); } catch (_) { } }
                throw error;
            }
            $('milkForm').reset();
            $('milkDate').value = todayISO();
            $('milkFilterDate').value = date;
            populateMilkDairies();
            await loadMilkEntries(date);
            toast('Litros guardados ✅', 'ok');
        } catch (err) {
            console.error(err);
            toast('No se pudo guardar: ' + errText(err), 'err', 5500);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function handleAddDairy() {
        const input = $('newDairyName');
        const name = input.value.trim();
        if (!name) { toast('Escribí el nombre del tambo.', 'err'); return; }
        if (state.milkDairies.some(d => norm(d.name) === norm(name))) { toast('Ese tambo ya existe.', 'err'); return; }
        const btn = $('btnAddDairy');
        btn.disabled = true;
        try {
            const { data, error } = await db.from('dairies').insert({ name, active: true }).select('id,name,active').single();
            if (error) throw error;
            await loadDairies();
            populateMilkDairies();
            if (data && data.id) $('milkDairy').value = data.id;
            input.value = '';
            toast('Tambo agregado ✅', 'ok');
        } catch (err) {
            console.error(err);
            toast('No se pudo agregar el tambo: ' + errText(err), 'err', 4500);
        } finally {
            btn.disabled = false;
        }
    }

    async function openReceipt(path) {
        try {
            const { data, error } = await db.storage.from('milk-remittances').createSignedUrl(path, 300);
            if (error) throw error;
            if (data && data.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
        } catch (err) {
            console.error(err);
            toast('No se pudo abrir el remito: ' + errText(err), 'err', 4500);
        }
    }

    async function deleteMilkEntry(id) {
        const row = state.milkEntries.find(x => x.id === id);
        if (!row) return;
        if (!confirm('¿Eliminar este registro de litros?')) return;
        const { error } = await db.from('milk_collection_entries').delete().eq('id', id);
        if (error) throw error;
        if (row.receipt_path) {
            try { await db.storage.from('milk-remittances').remove([row.receipt_path]); } catch (e) { console.warn(e); }
        }
        await loadMilkEntries($('milkFilterDate').value || todayISO());
        toast('Registro eliminado', 'ok');
    }

    /* ==================== ADMIN (USUARIOS) ==================== */
    async function loadUsers() {
        const { data, error } = await db.rpc('lf_list_users');
        if (error) throw error;
        renderUsers(data || []);
    }

    function renderUsers(users) {
        if (!users.length) {
            $('usersList').innerHTML = `<div class="empty-inline">No hay usuarios registrados.</div>`;
            return;
        }
        $('usersList').innerHTML = users.map(u => {
            const role = u.role || null;
            let actions = '';
            if (role === 'admin') actions = `<span class="pill">Administrador</span>`;
            else if (role === 'familia') actions = `<button class="mini-btn2 danger-soft" type="button" data-user-act="remove" data-user-id="${esc(u.user_id)}">Quitar acceso</button>`;
            else actions = `<button class="mini-btn2" type="button" data-user-act="grant" data-user-id="${esc(u.user_id)}">Dar acceso Familia</button>`;
            const roleTxt = role === 'admin' ? 'Administrador' : role === 'familia' ? 'Familia (puede usar pedidos, producción, clientes, leche e historial)' : 'Sin acceso';
            return `
            <div class="user-card" data-user-id="${esc(u.user_id)}">
                <div class="uc-main">
                    <strong>${esc(u.email || 'Sin correo')}</strong>
                    <small>${roleTxt}</small>
                </div>
                <div class="card-actions">${actions}</div>
            </div>`;
        }).join('');
    }

    async function setUserRole(userId, role) {
        const { error } = await db.rpc('lf_set_role', { p_user: userId, p_role: role });
        if (error) throw error;
        await loadUsers();
        toast(role === 'familia' ? 'Acceso de Familia otorgado ✅' : 'Acceso quitado', 'ok');
    }

    /* ==================== ADMIN (CORREO DEL RESUMEN DIARIO) ==================== */
    const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    const EMAIL_KIND_LABEL = { resumen: 'Resumen de las 11:00', aviso: 'Aviso de las 12:00' };
    const EMAIL_ORIGIN_LABEL = { cron: 'Automático', manual: 'Envío manual', prueba: 'Prueba' };
    const EMAIL_STATUS = {
        pendiente: { label: 'Enviando…', cls: 'warn' },
        enviado: { label: 'Enviado', cls: 'good' },
        error: { label: 'Error', cls: 'bad' },
        omitido: { label: 'Omitido', cls: 'info' }
    };
    let emailPollTimer = null;

    function setBtnBusy(btn, busy, busyText) {
        if (!btn) return;
        if (busy) {
            if (!btn.dataset.idleLabel) btn.dataset.idleLabel = btn.textContent;
            btn.disabled = true;
            btn.textContent = busyText || 'Procesando…';
        } else {
            btn.disabled = false;
            if (btn.dataset.idleLabel) {
                btn.textContent = btn.dataset.idleLabel;
                delete btn.dataset.idleLabel;
            }
        }
    }

    async function loadEmailAdmin() {
        if (!state.isAdmin) return;
        try {
            const { data, error } = await db.rpc('lf_email_config_get');
            if (error) throw error;
            state.emailConfig = data || {};
            renderEmailConfig();
            await refreshEmailLogs();
        } catch (e) {
            console.error(e);
            const pill = $('emailStatusPill');
            if (pill) { pill.className = 'pill bad'; pill.textContent = 'Error al cargar'; }
            const logs = $('emailLogs');
            if (logs) logs.innerHTML = `<div class="empty-inline">No se pudo cargar el correo: ${esc(errText(e))}</div>`;
        }
    }

    async function refreshEmailLogs() {
        clearTimeout(emailPollTimer);
        const { data, error } = await db.rpc('lf_email_logs', { p_limit: 12 });
        if (error) throw error;
        state.emailLogs = Array.isArray(data) ? data : [];
        renderEmailLogs();
        // Mientras haya envíos en curso, consultar de nuevo en unos segundos.
        if (state.emailLogs.some(l => l.status === 'pendiente')) {
            emailPollTimer = setTimeout(() => {
                if (state.isAdmin && state.activeView === 'admin') {
                    refreshEmailLogs().catch(e => console.error(e));
                }
            }, 3500);
        }
    }

    function renderEmailConfig() {
        const cfg = state.emailConfig || {};
        const pill = $('emailStatusPill');
        if (pill) {
            if (cfg.enabled) { pill.className = 'pill good'; pill.textContent = 'Activo'; }
            else if (cfg.has_api_key && cfg.from_email) { pill.className = 'pill info'; pill.textContent = 'Listo para activar'; }
            else { pill.className = 'pill'; pill.textContent = 'Sin configurar'; }
        }
        const provider = $('emailProvider');
        if (provider) provider.value = cfg.provider === 'resend' ? 'resend' : 'brevo';
        if ($('emailFromName')) $('emailFromName').value = cfg.from_name || 'La Fábrica';
        if ($('emailTo')) $('emailTo').value = cfg.to_email || 'charlisanna131271@gmail.com';
        if ($('emailAlertTo')) $('emailAlertTo').value = cfg.alert_email || 'charlisanna131271@gmail.com';
        if ($('emailFrom')) $('emailFrom').value = cfg.from_email || '';
        if ($('emailEnabled')) $('emailEnabled').checked = !!cfg.enabled;
        const keyInput = $('emailApiKey');
        if (keyInput) {
            keyInput.value = '';
            keyInput.placeholder = cfg.has_api_key
                ? `Guardada (${cfg.api_key_hint || '••••'}) · dejá vacío para conservarla`
                : 'Pegá acá la clave API del proveedor';
        }
        const hint = $('emailKeyHint');
        if (hint) {
            hint.textContent = cfg.has_api_key
                ? 'La clave API está guardada cifrada en Supabase Vault. No se muestra en la app; si la cambiás, pegá la nueva.'
                : 'La clave API se guarda cifrada en Supabase Vault y nunca se muestra en la app.';
        }
        updateEmailProviderHints();
    }

    function updateEmailProviderHints() {
        const p = $('emailProvider') ? $('emailProvider').value : 'brevo';
        const from = $('emailFrom');
        if (from) {
            from.placeholder = p === 'resend' ? 'onboarding@resend.dev' : 'tu@gmail.com';
        }
    }

    async function saveEmailConfig(e) {
        if (e) e.preventDefault();
        const provider = $('emailProvider') ? $('emailProvider').value : 'brevo';
        const to = ($('emailTo').value || '').trim();
        const alert = ($('emailAlertTo').value || '').trim();
        const from = ($('emailFrom').value || '').trim();
        const fromName = ($('emailFromName').value || '').trim() || 'La Fábrica';
        const key = ($('emailApiKey').value || '').trim();
        const enabled = $('emailEnabled').checked;
        const cfg = state.emailConfig || {};
        if (!EMAIL_RE.test(to)) { toast('El correo de papá (destinatario) no es válido.', 'err'); return; }
        if (alert && !EMAIL_RE.test(alert)) { toast('El correo de aviso no es válido.', 'err'); return; }
        if (from && !EMAIL_RE.test(from)) { toast('El correo remitente no es válido.', 'err'); return; }
        if (enabled) {
            if (!from) { toast('Para activar el envío cargá el correo remitente verificado en el proveedor.', 'err'); return; }
            if (!key && !cfg.has_api_key) { toast('Para activar el envío pegá la clave API del proveedor.', 'err'); return; }
        }
        const btn = $('btnSaveEmail');
        setBtnBusy(btn, true, 'Guardando…');
        try {
            const { data, error } = await db.rpc('lf_email_config_set', {
                p_provider: provider,
                p_to_email: to,
                p_alert_email: alert || to,
                p_from_email: from,
                p_from_name: fromName,
                p_enabled: enabled,
                p_api_key: key || null,
                p_reply_to: cfg.reply_to || null
            });
            if (error) throw error;
            state.emailConfig = data || {};
            renderEmailConfig();
            toast(enabled ? 'Correo guardado y activado ✅' : 'Correo guardado (envío automático desactivado)', 'ok');
            await refreshEmailLogs().catch(e => console.error(e));
        } catch (err2) {
            console.error(err2);
            toast('No se pudo guardar el correo: ' + errText(err2), 'err', 5500);
        } finally {
            setBtnBusy(btn, false);
        }
    }

    function emailSendError(res, fallback) {
        const data = res && res.data;
        if (res && res.error) return errText(res.error);
        if (data && data.ok) return null;
        if (data && data.skipped && data.reason === 'deshabilitado') return data.message || 'El envío automático está desactivado.';
        return (data && (data.error || data.message)) || fallback || 'No se pudo enviar el correo.';
    }

    async function sendTestEmailNow() {
        const cfg = state.emailConfig || {};
        if (!cfg.has_api_key) { toast('Primero guardá la clave API del proveedor.', 'err'); return; }
        if (!cfg.from_email) { toast('Primero guardá el correo remitente.', 'err'); return; }
        const btn = $('btnTestEmail');
        setBtnBusy(btn, true, 'Enviando prueba…');
        try {
            const res = await db.rpc('lf_email_send_test', { p_to_email: null });
            const msg = emailSendError(res, 'No se pudo enviar la prueba.');
            if (msg) { toast(msg, 'err', 5500); return; }
            toast(`Prueba enviada a ${res.data.recipient || 'tu correo'}. Puede tardar unos segundos en llegar.`, 'ok', 5000);
            await refreshEmailLogs().catch(e => console.error(e));
        } catch (err) {
            console.error(err);
            toast('No se pudo enviar la prueba: ' + errText(err), 'err', 5500);
        } finally {
            setBtnBusy(btn, false);
        }
    }

    async function sendSummaryEmailNow() {
        const btn = $('btnSendSummaryEmail');
        setBtnBusy(btn, true, 'Enviando resumen…');
        try {
            const res = await db.rpc('lf_email_send_summary_now');
            const msg = emailSendError(res, 'No se pudo enviar el resumen.');
            if (msg) { toast(msg, 'err', 5500); return; }
            toast(`Resumen de hoy enviado a ${res.data.recipient || 'papá'}.`, 'ok', 5000);
            await refreshEmailLogs().catch(e => console.error(e));
        } catch (err) {
            console.error(err);
            toast('No se pudo enviar el resumen: ' + errText(err), 'err', 5500);
        } finally {
            setBtnBusy(btn, false);
        }
    }

    function renderEmailLogs() {
        const box = $('emailLogs');
        if (!box) return;
        const logs = state.emailLogs || [];
        if (!logs.length) {
            box.innerHTML = `<div class="empty-inline">Todavía no hay envíos registrados. Cuando se mande el resumen o un aviso, aparece acá.</div>`;
            return;
        }
        box.innerHTML = logs.map(l => {
            const st = EMAIL_STATUS[l.status] || { label: l.status || '—', cls: '' };
            const kind = EMAIL_KIND_LABEL[l.kind] || l.kind || 'Envío';
            const origin = EMAIL_ORIGIN_LABEL[l.origin] || l.origin || '';
            const when = dateTimeFmt(l.created_at);
            const sent = l.sent_at ? `Enviado ${dateTimeFmt(l.sent_at)}` : '';
            return `
            <div class="email-log">
                <div class="el-main">
                    <div class="el-title">
                        <span>${esc(kind)}</span>
                        <span class="el-date">${esc(dateFmt(l.summary_date))}</span>
                        <span class="pill ${esc(st.cls)}">${esc(st.label)}</span>
                    </div>
                    <small>${esc(l.subject || '')}</small>
                    <small>Para ${esc(l.recipient || '—')}${origin ? ' · ' + esc(origin) : ''}</small>
                    ${l.error ? `<small class="el-note err">${esc(l.error)}</small>` : ''}
                </div>
                <div class="el-side">${esc(when)}${sent ? `<br>${esc(sent)}` : ''}</div>
            </div>`;
        }).join('');
    }


    /* ==================== EVENTOS ==================== */
    function safe(promise) {
        Promise.resolve(promise).catch(e => { console.error(e); toastError(e); });
    }

    async function openPasteWithClipboard() {
        openPasteSheet();
        try {
            const t = await navigator.clipboard.readText();
            if (t && t.trim()) {
                $('pasteText').value = t;
                renderPastePreview();
            }
        } catch (e) {
            $('pasteMsg').textContent = 'No pude leer el portapapeles automáticamente. Pegá el pedido en el cuadro de arriba.';
        }
    }

    function wireEvents() {
        // ---------- Sesión ----------
        $('loginForm').addEventListener('submit', handleLoginSubmit);
        $('btnRetryAccess').addEventListener('click', async () => {
            try {
                const { data } = await db.auth.getSession();
                await handleSession(data && data.session ? data.session : null);
            } catch (e) { toastError(e); }
        });
        $('btnNoAccessLogout').addEventListener('click', logout);
        $('btnLogout').addEventListener('click', () => { if (confirm('¿Cerrar sesión?')) logout(); });

        // ---------- Navegación / modales ----------
        $('mainNav').addEventListener('click', e => {
            const tab = e.target.closest('.tab[data-view]');
            if (tab) switchView(tab.dataset.view);
        });
        document.addEventListener('click', e => { if (e.target.closest('[data-close-sheet]')) closeSheets(); });
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (document.querySelector('.sheet.open')) closeSheets();
            else if ($('cartDrawer').classList.contains('open')) closeCart();
        });

        // ---------- Pedidos (POS) ----------
        $('posSearch').addEventListener('input', e => { state.posSearch = e.target.value; renderPOS(); });
        $('posCategories').addEventListener('click', e => {
            const b = e.target.closest('[data-cat]');
            if (!b) return;
            const cat = b.dataset.cat;
            if (!cat) state.selectedCategories.clear();
            else if (state.selectedCategories.has(cat)) state.selectedCategories.delete(cat);
            else state.selectedCategories.add(cat);
            renderPOS();
        });
        $('posProducts').addEventListener('click', e => {
            const fav = e.target.closest('[data-pos-act="flavors"]');
            if (fav) { openFlavors(fav.dataset.pid); return; }
            handleQtyArea(e, $('posProducts'));
        });
        $('posProducts').addEventListener('change', e => handleQtyArea(e, $('posProducts')));
        $('flavorsBody').addEventListener('click', e => {
            if (e.target.closest('[data-flav-close]')) { closeSheets(); return; }
            handleQtyArea(e, $('flavorsBody'));
        });
        $('flavorsBody').addEventListener('change', e => handleQtyArea(e, $('flavorsBody')));
        $('btnPaste').addEventListener('click', openPasteSheet);
        $('btnPastePrint').addEventListener('click', () => safe(openPasteWithClipboard()));
        $('btnCancelEdit').addEventListener('click', cancelEditOrder);

        // ---------- Carrito ----------
        $('posCartBtn').addEventListener('click', openCart);
        $('btnOpenCart').addEventListener('click', openCart);
        $('btnCloseCart').addEventListener('click', closeCart);
        $('cartBackdrop').addEventListener('click', closeCart);
        $('sheetBackdrop').addEventListener('click', closeSheets);
        $('cartCustomer').addEventListener('input', syncCartCustomerUI);
        $('cartCustomer').addEventListener('change', syncCartCustomerUI);
        $('btnPickCustomer').addEventListener('click', openCustomerPicker);
        $('customerPickerSearch').addEventListener('input', renderCustomerPicker);
        $('customerPickerList').addEventListener('click', e => {
            const b = e.target.closest('[data-pick-customer]');
            if (b) pickCustomer(b.dataset.pickCustomer);
        });
        $('cartList').addEventListener('click', e => {
            const item = e.target.closest('.cart-item');
            const el = e.target.closest('[data-cart-act]');
            if (!item || !el) return;
            const key = item.dataset.key;
            const act = el.dataset.cartAct;
            if (act === 'inc' || act === 'dec') {
                const step = Number(el.dataset.step) || 1;
                incLine(key, act === 'dec' ? -step : step);
            } else if (act === 'remove') {
                removeLine(key);
            }
        });
        $('cartList').addEventListener('change', e => {
            const item = e.target.closest('.cart-item');
            const el = e.target.closest('[data-cart-act]');
            if (!item || !el) return;
            const key = item.dataset.key;
            if (el.dataset.cartAct === 'price') setLinePrice(key, el.value);
            else if (el.dataset.cartAct === 'qty') setLineQty(key, el.value);
        });
        $('btnSaveOrder').addEventListener('click', () => { safe(saveOrder()); });
        $('btnWhatsapp').addEventListener('click', () => safe(handleWhatsappCart()));
        $('btnCopy').addEventListener('click', () => safe(handleCopyCart()));
        $('btnPrint').addEventListener('click', printDefaultCart);
        $('btnEmptyCart').addEventListener('click', () => {
            if (!state.cart.length) { toast('El carrito ya está vacío.'); return; }
            if (!confirm('¿Vaciar todo el carrito?')) return;
            clearCart();
            if (!state.editingOrder) resetCartCustomerFields();
            toast('Carrito vaciado');
        });

        // ---------- Pegar pedido de WhatsApp ----------
        $('pasteText').addEventListener('input', renderPastePreview);
        $('btnPasteFromClipboard').addEventListener('click', () => safe(handlePasteFromClipboard()));
        $('btnPasteClear').addEventListener('click', () => { $('pasteText').value = ''; renderPastePreview(); });
        $('btnPasteToCart').addEventListener('click', () => safe(handlePasteToCart()));
        $('btnPasteSavePrint').addEventListener('click', () => safe(handlePasteSavePrint()));

        // ---------- Pedido guardado (hoja) ----------
        $('savedPrint').addEventListener('click', printSavedOrder);
        $('savedWa').addEventListener('click', handleWhatsappSaved);
        $('savedViewOrders').addEventListener('click', () => { closeSheets(); switchView('guardados'); });
        $('savedClose').addEventListener('click', () => { closeSheets(); switchView('pedidos'); });

        // ---------- Guardados ----------
        $('btnReloadOrders').addEventListener('click', () => safe(loadOrders().then(() => toast('Pedidos actualizados', 'ok'))));
        $('ordersSearch').addEventListener('input', renderOrders);
        $('ordersStatusChips').addEventListener('click', e => {
            const b = e.target.closest('[data-order-status]');
            if (!b) return;
            state.ordersStatus = b.dataset.orderStatus;
            renderOrders();
        });
        $('ordersList').addEventListener('click', e => {
            const btn = e.target.closest('[data-order-act]');
            if (!btn) return;
            const card = btn.closest('[data-order-id]');
            if (!card) return;
            const order = state.orders.find(o => o.id === card.dataset.orderId);
            handleOrderAction(btn.dataset.orderAct, order);
        });
        $('ordersList').addEventListener('change', e => {
            const sel = e.target.closest('[data-order-status-select]');
            if (!sel) return;
            safe(changeOrderStatus(sel.dataset.orderStatusSelect, sel.value, sel));
        });

        // ---------- Clientes ----------
        $('btnNewCustomer').addEventListener('click', () => openCustomerSheet(null));
        $('customersSearch').addEventListener('input', renderCustomers);
        $('customersFilterChips').addEventListener('click', e => {
            const b = e.target.closest('[data-customer-filter]');
            if (!b) return;
            state.customersFilter = b.dataset.customerFilter;
            renderCustomers();
        });
        $('customersList').addEventListener('click', e => {
            const btn = e.target.closest('[data-customer-act]');
            if (!btn) return;
            const card = btn.closest('[data-customer-id]');
            if (!card) return;
            const c = state.customers.find(x => x.id === card.dataset.customerId);
            if (!c) return;
            const act = btn.dataset.customerAct;
            if (act === 'edit') openCustomerSheet(c);
            else if (act === 'toggle') safe(toggleCustomer(c));
            else if (act === 'delete') safe(deleteCustomer(c));
        });
        $('customerForm').addEventListener('submit', handleCustomerSubmit);

        // ---------- Historial ----------
        $('btnRunHistory').addEventListener('click', () => safe(runHistorySearch()));
        $('btnRunSales').addEventListener('click', () => safe(runSalesReport()));

        // ---------- Catálogo ----------
        $('btnNewProduct').addEventListener('click', () => openProductSheet(null));
        $('catalogSearch').addEventListener('input', renderCatalog);
        $('catalogFilter').addEventListener('change', e => { state.catalogFilter = e.target.value; renderCatalog(); });
        $('catalogList').addEventListener('click', e => {
            const b = e.target.closest('[data-product-act]');
            if (!b) return;
            const act = b.dataset.productAct;
            const pid = b.dataset.pid;
            if (act === 'edit') {
                const p = productById(pid);
                if (p) openProductSheet(p);
            } else if (act === 'toggle') safe(toggleProduct(pid));
        });
        $('catalogCategories').addEventListener('click', e => {
            const t = e.target.closest('[data-category-toggle]');
            if (t) { safe(toggleCategory(t.dataset.categoryToggle)); return; }
            const d = e.target.closest('[data-category-delete]');
            if (d) safe(deleteCategory(d.dataset.categoryDelete));
        });
        $('catalogFlavors').addEventListener('click', e => {
            const t = e.target.closest('[data-flavor-toggle]');
            if (t) { safe(toggleFlavor(t.dataset.flavorToggle)); return; }
            const d = e.target.closest('[data-flavor-delete]');
            if (d) safe(deleteFlavor(d.dataset.flavorDelete));
        });
        $('btnAddCategory').addEventListener('click', () => safe(addCategory()));
        $('btnAddFlavor').addEventListener('click', () => safe(addFlavor()));
        $('newCategoryName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(addCategory()); } });
        $('newFlavorName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(addFlavor()); } });
        $('productForm').addEventListener('submit', handleProductSubmit);

        // ---------- Producción ----------
        $('prodDate').addEventListener('change', e => {
            const d = e.target.value;
            if (!d) return;
            state.prodDate = d;
            safe(loadProductionDay(d));
        });
        $('btnSaveProduction').addEventListener('click', () => safe(saveProduction()));
        $('btnPrintProduction').addEventListener('click', () => safe(printProduction()));
        $('btnClearProduction').addEventListener('click', clearProductionInputs);
        $('btnCompareProduction').addEventListener('click', () => safe(handleCompareProduction()));
        $('btnOpenExtra').addEventListener('click', openExtraSheet);
        $('btnAddExtra').addEventListener('click', () => safe(addExtraProduction()));
        $('extraProduct').addEventListener('change', handleExtraProductChange);
        $('extraFlavor').addEventListener('click', e => {
            const b = e.target.closest('[data-extra-flavor]');
            if (!b) return;
            state.extraFlavor = b.dataset.extraFlavor;
            renderExtraFlavorChips();
        });
        $('extraUnit').addEventListener('click', e => {
            const b = e.target.closest('[data-extra-unit]');
            if (!b) return;
            state.extraUnit = b.dataset.extraUnit;
            renderExtraUnitChips();
        });
        $('extraQtyMinus').addEventListener('click', () => stepExtraQty(-1));
        $('extraQtyPlus').addEventListener('click', () => stepExtraQty(1));
        $('prodLoadedList').addEventListener('change', e => {
            const cb = e.target.closest('[data-prod-done]');
            if (!cb) return;
            const row = cb.closest('[data-prod-item-id]');
            if (!row) return;
            safe(toggleProdDone(row.dataset.prodItemId, cb.checked).catch(err => { cb.checked = !cb.checked; throw err; }));
        });
        $('prodLoadedList').addEventListener('click', e => {
            const b = e.target.closest('[data-prod-del]');
            if (!b) return;
            const row = b.closest('[data-prod-item-id]');
            if (row) safe(deleteProdItem(row.dataset.prodItemId));
        });

        // ---------- Leche ----------
        $('milkForm').addEventListener('submit', handleMilkSubmit);
        $('btnAddDairy').addEventListener('click', () => safe(handleAddDairy()));
        $('newDairyName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(handleAddDairy()); } });
        $('milkFilterDate').addEventListener('change', e => { const d = e.target.value; if (d) safe(loadMilkEntries(d)); });
        $('btnRefreshMilk').addEventListener('click', () => safe(loadMilkEntries($('milkFilterDate').value || todayISO()).then(() => toast('Registros actualizados', 'ok'))));
        $('milkEntries').addEventListener('click', e => {
            const view = e.target.closest('[data-open-receipt]');
            if (view) { safe(openReceipt(view.dataset.openReceipt)); return; }
            const del = e.target.closest('[data-delete-milk]');
            if (del) safe(deleteMilkEntry(del.dataset.deleteMilk));
        });

        // ---------- Admin ----------
        $('btnReloadUsers').addEventListener('click', () => safe(Promise.all([loadUsers(), loadEmailAdmin()]).then(() => toast('Datos actualizados', 'ok'))));
        $('usersList').addEventListener('click', e => {
            const b = e.target.closest('[data-user-act]');
            if (!b) return;
            const userId = b.dataset.userId;
            const act = b.dataset.userAct;
            b.disabled = true;
            safe(setUserRole(userId, act === 'grant' ? 'familia' : null).catch(err => { b.disabled = false; throw err; }));
        });

        // ---------- Admin: correo del resumen diario ----------
        $('emailConfigForm').addEventListener('submit', e => safe(saveEmailConfig(e)));
        $('emailProvider').addEventListener('change', updateEmailProviderHints);
        $('btnTestEmail').addEventListener('click', () => safe(sendTestEmailNow()));
        $('btnSendSummaryEmail').addEventListener('click', () => safe(sendSummaryEmailNow()));
        $('btnReloadEmailLogs').addEventListener('click', () => safe(refreshEmailLogs().then(() => toast('Envíos actualizados', 'ok'))));
    }

    /* ==================== INICIO ==================== */
    function init() {
        try { wireEvents(); } catch (e) { console.error('Error enlazando eventos:', e); }
        initAuth();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

})();
 + money(it.unit_price) : ''}`).join('\\n') +
                `\\nTotal: ${money(order.total || 0)}`;
            details.append(summary, body);
            box.appendChild(details);
        });
    }

    /* ==================== MENSAJES WHATSAPP / COPIAR ==================== */
    function buildCartMessage(nameOverride) {
        const name = (nameOverride || $('cartCustomer').value.trim() || 'CLIENTE');
        let m = `🧀 *PEDIDO - LA FÁBRICA*\n👤 Cliente: ${name}\n--------------------------\n`;
        groupByCategory(state.cart).forEach(([cat, list]) => {
            m += `\n*${String(cat).toUpperCase()}*\n`;
            list.forEach(l => {
                const kg = isKiloLine(l);
                m += `• ${lineFullName(l)} ${lineQtyTxt(l)} — ${money(l.unit_price)}${kg ? '/kg' : ' c/u'} — Subtotal: ${money(lineSubtotal(l))}\n`;
            });
        });
        m += `\n💰 *Total: $${money(cartTotal())}*`;
        const note = $('cartNotes').value.trim();
        if (note) m += `\n\n📝 Nota: ${note}`;
        return m;
    }

    function buildOrderMessage(order) {
        const items = order.items || order.order_items || [];
        let m = `🧀 *PEDIDO - LA FÁBRICA*${order.order_number != null ? ' #' + order.order_number : ''}\n👤 Cliente: ${order.customer_name || 'CLIENTE'}\n--------------------------\n`;
        groupByCategory(items).forEach(([cat, list]) => {
            m += `\n*${String(cat).toUpperCase()}*\n`;
            list.forEach(it => {
                const q = Number(it.quantity) || 0;
                const pu = Number(it.unit_price) || 0;
                const sub = it.subtotal != null ? Number(it.subtotal) : round2(q * pu);
                const kg = itemIsKilo(it);
                const name = it.product_name + (it.flavor ? ' - ' + it.flavor : '');
                m += `• ${name} ${kg ? fmtQty(q) + ' kg' : 'x' + fmtQty(q)} — ${money(pu)}${kg ? '/kg' : ' c/u'} — Subtotal: ${money(sub)}\n`;
            });
        });
        m += `\n💰 *Total: $${money(order.total)}*`;
        if (order.notes) m += `\n\n📝 Nota: ${order.notes}`;
        return m;
    }

    function openWhatsapp(text) {
        const num = String(CONFIG.WHATSAPP_NUMBER || '').replace(/\D/g, '');
        window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (_) { }
            ta.remove();
            return ok;
        }
    }

    async function handleWhatsappCart() {
        if (!state.cart.length) { toast('Tu carrito está vacío.', 'err'); return; }
        openWhatsapp(buildCartMessage());
    }

    async function handleCopyCart() {
        if (!state.cart.length) { toast('Tu carrito está vacío.', 'err'); return; }
        const ok = await copyText(buildCartMessage());
        toast(ok ? 'Pedido copiado ✅' : 'No se pudo copiar. Probá de nuevo.', ok ? 'ok' : 'err');
    }

    function handleWhatsappSaved() {
        if (!state.lastSaved) { toast('No hay un pedido guardado.', 'err'); return; }
        openWhatsapp(buildOrderMessage(state.lastSaved));
    }

    /* ==================== PEGAR PEDIDO DE WHATSAPP ==================== */
    const ALIAS_SABORES = [
        ['chimichurri', 'Chimichurri'], ['chimi', 'Chimichurri'],
        ['pimienta negra', 'Pimienta negra'], ['pimienta', 'Pimienta negra'],
        ['naturales', 'Natural'], ['natural', 'Natural'],
        ['oregano', 'Orégano'], ['aji', 'Ají'],
        ['provenzal', 'Provenzal'], ['albahaca', 'Albahaca'], ['pesto', 'Pesto'],
        ['locoto', 'Locoto'], ['venezolano', 'Venezolano']
    ];
    const PRODUCT_ALIASES = [
        ['criollitos vacio', 'Criollitos al vacío'],
        ['criollo grande', 'Queso Criollo Grande'],
        ['criollo grande envasado', 'Criollo Grande Envasado'],
        ['queso barra', 'Queso criollo en barra'],
        ['barra de queso', 'Queso criollo en barra'],
        ['salame por kilo', 'Salames por kilo'],
        ['salame kilo', 'Salames por kilo'],
        ['salames kilo', 'Salames por kilo'],
        ['quesillos x 10', 'Quesillos x10']
    ];
    let catalogMatcher = null;

    function buildCatalogMatcher() {
        const products = state.products.filter(p => p.active);
        const flavs = activeFlavors();
        const map = new Map();
        const aliasesForFlavor = fname => {
            const set = new Set([norm(fname)]);
            ALIAS_SABORES.forEach(([a, canon]) => { if (canon === fname) set.add(a); });
            return Array.from(set);
        };
        const baseNamesFor = p => {
            const set = new Set([norm(p.name)]);
            PRODUCT_ALIASES.forEach(([alias, canon]) => { if (canon === p.name) set.add(alias); });
            return Array.from(set);
        };
        products.forEach(p => {
            const bases = baseNamesFor(p);
            if (p.has_flavors && flavs.length) {
                bases.forEach(base => {
                    // Sin sabor indicado: se toma como Natural.
                    if (!map.has(base)) map.set(base, { product: p, flavor: 'Natural' });
                    flavs.forEach(f => {
                        const fa = aliasesForFlavor(f.name);
                        [base + ' - ', base + ' ', base + ' ('].forEach((prefix, idx) => {
                            fa.forEach(alias => {
                                const text = idx === 2 ? prefix + alias + ')' : prefix + alias;
                                if (!map.has(text)) map.set(text, { product: p, flavor: f.name });
                            });
                        });
                    });
                });
            } else {
                bases.forEach(base => { if (!map.has(base)) map.set(base, { product: p, flavor: null }); });
            }
        });
        catalogMatcher = { map, products, flavs };
        return catalogMatcher;
    }

    function normalizeFlavorToken(token) {
        const n = norm(token);
        if (!n) return null;
        const hit = ALIAS_SABORES.find(([a]) => a === n);
        if (hit) return hit[1];
        const f = state.flavors.find(x => norm(x.name) === n);
        return f ? f.name : null;
    }

    function cleanPastedName(name) {
        return String(name || '').replace(/\(\s*kg\s*\)/ig, ' ').replace(/\s+kg\s*$/i, '').replace(/\s+/g, ' ').trim();
    }

    function matchCatalogItem(rawName) {
        if (!catalogMatcher) buildCatalogMatcher();
        const n = norm(cleanPastedName(rawName));
        if (!n) return null;
        return catalogMatcher.map.get(n) || null;
    }

    function resolvePastedItem(raw) {
        const nameClean = cleanPastedName(raw.rawName);
        const match = matchCatalogItem(nameClean);
        const parsedSub = raw.parsedSubtotal;
        if (match) {
            const p = match.product;
            const kg = isKiloProduct(p);
            return {
                product_id: p.id,
                product_name: p.name,
                flavor: p.has_flavors ? (match.flavor || 'Natural') : null,
                category: p.category,
                unit: kg ? 'kg' : 'unidad',
                qty: kg ? round3(raw.qty) : Math.round(raw.qty),
                unit_price: round2(raw.unitPrice),
                base_price: p.price,
                image: p.image,
                matched: true,
                libre: false,
                rawName: nameClean,
                parsedSubtotal: parsedSub
            };
        }
        // Producto que no está en el catálogo: se guarda como ítem libre.
        let flavor = null;
        let baseName = nameClean;
        const idx = nameClean.lastIndexOf(' - ');
        if (idx > 0) {
            const maybe = normalizeFlavorToken(nameClean.slice(idx + 3));
            if (maybe) {
                flavor = maybe;
                baseName = nameClean.slice(0, idx).trim();
            }
        }
        return {
            product_id: null,
            product_name: baseName || nameClean || 'Producto',
            flavor,
            category: raw.category || CATEGORY_FALLBACK,
            unit: raw.isKg ? 'kg' : 'unidad',
            qty: raw.isKg ? round3(raw.qty) : Math.round(raw.qty),
            unit_price: round2(raw.unitPrice),
            base_price: null,
            image: null,
            matched: false,
            libre: true,
            rawName: nameClean,
            parsedSubtotal: parsedSub
        };
    }

    function parseWhatsAppOrder(text) {
        buildCatalogMatcher();
        const lines = String(text || '').replace(/\*/g, '').split(/\r?\n/);
        let cliente = '', total = null, cat = '', enNota = false;
        const nota = [], rawItems = [], ignoradas = [];
        const catsNorm = state.categories.map(c => [norm(c.name), c.name]);

        // Formato actual: "• Criollitos - Natural x6 — 4.900 c/u — Subtotal: 29.400"
        const reNew = /^(.+?)\s+(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(kg)?\s*[—–-]\s*\$?\s*([\d.,]+)\s*(?:\/\s*kg|c\/u|por\s*kg)?\s*(?:[—–-]\s*subtotal\s*:\s*\$?\s*([\d.,]+))?\s*$/i;
        // Formato viejo: "• Producto x6 ($40.800)" o "• Producto 2,5 kg ($27.500)"
        const reOld = /^(.+?)\s+(?:x\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*kg)\s*\(\s*\$?\s*([\d.,]+)\s*\)\s*$/i;

        for (const rawLine of lines) {
            // Saca viñetas/emojis iniciales.
            const l = rawLine.replace(/^[^0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/u, '').trim();
            if (!l) continue;

            if (enNota) { nota.push(l); continue; }

            const mNota = l.match(/^(?:notas?)\s*:\s*(.*)$/i);
            if (mNota) { enNota = true; if (mNota[1]) nota.push(mNota[1].trim()); continue; }

            const mCli = l.match(/^cliente\s*:\s*(.+)$/i);
            if (mCli) { cliente = mCli[1].trim(); continue; }

            if (/^total\s*:?\s*\$?\s*[\d.,]+/i.test(l)) {
                const mTot = l.match(/^total\s*:?\s*\$?\s*([\d.,]+)/i);
                if (mTot) total = wpMoney(mTot[1]);
                continue;
            }

            const mNew = l.match(reNew);
            if (mNew) {
                const kilos = !!mNew[3];
                const qty = wpQty(mNew[2]);
                const pu = wpMoney(mNew[4]);
                const sub = mNew[5] != null ? wpMoney(mNew[5]) : NaN;
                if (qty > 0 && isFinite(pu)) {
                    rawItems.push({ rawName: mNew[1].trim(), qty, isKg: kilos, unitPrice: pu, parsedSubtotal: isFinite(sub) ? sub : null, category: cat });
                } else {
                    ignoradas.push(l);
                }
                continue;
            }

            const mOld = l.match(reOld);
            if (mOld) {
                const kilos = mOld[3] !== undefined;
                const qty = kilos ? wpQty(mOld[3]) : parseInt(String(mOld[2]).replace(',', '.'), 10);
                const sub = wpMoney(mOld[4]);
                if (qty > 0 && isFinite(sub)) {
                    rawItems.push({ rawName: mOld[1].trim(), qty, isKg: kilos, unitPrice: sub / qty, parsedSubtotal: sub, category: cat });
                } else {
                    ignoradas.push(l);
                }
                continue;
            }

            const n = norm(l);
            const hit = catsNorm.find(c => c[0] === n);
            if (hit) { cat = hit[1]; continue; }
            if (n === norm(CATEGORY_FALLBACK)) { cat = CATEGORY_FALLBACK; continue; }
            if (/pedido/i.test(n) && n.length < 40) continue;
            if (/^[A-ZÁÉÍÓÚÜÑ\s]{3,30}$/.test(l)) {
                cat = l.charAt(0) + l.slice(1).toLowerCase();
                continue;
            }
            ignoradas.push(l);
        }

        const items = rawItems.map(resolvePastedItem).filter(it => it.qty > 0);
        const suma = round2(items.reduce((s, it) => s + round2(it.qty * it.unit_price), 0));
        const totalLeido = total !== null && isFinite(total);
        return {
            cliente: cliente || '',
            nota: nota.join('\n').trim(),
            items,
            ignoradas,
            totalLeido,
            totalDeclarado: totalLeido ? total : null,
            suma,
            total: totalLeido ? total : suma
        };
    }

    function setPasteButtons(enabled) {
        $('btnPasteToCart').disabled = !enabled;
        $('btnPasteSavePrint').disabled = !enabled;
    }

    function openPasteSheet() {
        $('pasteText').value = '';
        $('pastePreview').innerHTML = '';
        $('pasteMsg').textContent = '';
        state.lastPaste = null;
        setPasteButtons(false);
        openSheet('pasteSheet');
        setTimeout(() => { try { $('pasteText').focus(); } catch (_) { } }, 260);
    }

    function renderPastePreview() {
        const text = $('pasteText').value;
        const prev = $('pastePreview');
        $('pasteMsg').textContent = '';
        if (!text.trim()) {
            prev.innerHTML = '';
            state.lastPaste = null;
            setPasteButtons(false);
            return;
        }
        const r = parseWhatsAppOrder(text);
        state.lastPaste = r;
        if (!r.items.length) {
            prev.innerHTML = `<p style="color:var(--danger);font-size:13px;line-height:1.5">No encontré productos. Pegá el pedido tal como llega de WhatsApp, por ejemplo:<br><code>• Criollitos - Natural x6 — 4.900 c/u — Subtotal: 29.400</code></p>`;
            setPasteButtons(false);
            return;
        }
        let h = `<div class="paste-preview"><div class="pp-title">Pedido de ${esc(r.cliente || 'Consumidor final')} · ${r.items.length} ítem${r.items.length === 1 ? '' : 's'}</div>`;
        r.items.forEach(it => {
            const kg = it.unit === 'kg';
            const qTxt = kg ? fmtQty(it.qty) + ' kg' : 'x' + fmtQty(it.qty);
            const matchedTxt = it.matched ? '✓ ' + esc(it.category) : 'Sin catálogo · se guarda igual';
            h += `<div class="paste-item">
                <div class="pi-main">
                    <div>${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''}</div>
                    <div class="pi-sub">${qTxt} × $${money(it.unit_price)} ${kg ? '/kg' : 'c/u'} · ${matchedTxt}</div>
                </div>
                <div class="pi-total">$${money(it.qty * it.unit_price)}</div>
            </div>`;
        });
        h += `<div class="paste-total"><span>Total de los ítems</span><span>$${money(r.suma)}</span></div>`;
        if (r.nota) h += `<div class="hint" style="margin-top:8px"><b>Nota:</b> ${esc(r.nota).replace(/\n/g, '<br>')}</div>`;
        if (r.totalLeido && Math.abs(r.totalDeclarado - r.suma) > 0.5) {
            h += `<div class="paste-warn">⚠️ El pedido dice $${money(r.totalDeclarado)} pero los ítems suman $${money(r.suma)}. Al guardar se usa el total de los ítems.</div>`;
        }
        if (r.ignoradas.length) {
            h += `<div class="paste-warn">⚠️ No entendí estas líneas (no se cargan): ${r.ignoradas.map(esc).join(' | ')}</div>`;
        }
        h += `</div>`;
        prev.innerHTML = h;
        setPasteButtons(true);
    }

    function cleanClientName(name) {
        const n = String(name || '').trim();
        if (!n || norm(n) === 'cliente') return 'Consumidor final';
        return n;
    }

    function applyParsedToCart(parsed) {
        state.editingOrder = null;
        state.cart = [];
        state.libreSeq = 0;
        parsed.items.forEach(it => {
            if (it.product_id) {
                const p = productById(it.product_id);
                if (p) {
                    const line = makeProductLine(p, it.flavor, it.qty, it.unit_price);
                    const existing = findLine(line.key);
                    if (existing) existing.qty = isKiloLine(existing) ? round3(existing.qty + line.qty) : Math.round(existing.qty + line.qty);
                    else state.cart.push(line);
                    return;
                }
            }
            state.cart.push(makeFreeLine({
                product_name: it.product_name,
                flavor: it.flavor,
                category: it.category,
                unit: it.unit,
                qty: it.qty,
                unit_price: it.unit_price
            }));
        });

        const cli = cleanClientName(parsed.cliente);
        $('cartCustomer').value = cli;
        $('cartPhone').value = '';
        $('cartDelivery').value = '';
        const c = findCustomerByName(cli);
        if (c && c.phone) $('cartPhone').value = c.phone;
        $('cartNotes').value = parsed.nota || '';
        syncCartCustomerUI();
        renderEditBanner();
        afterCartChange();
    }

    async function handlePasteToCart() {
        if (!state.lastPaste || !state.lastPaste.items.length) return;
        applyParsedToCart(state.lastPaste);
        closeSheets();
        openCart();
        toast('Pedido cargado al carrito', 'ok');
    }

    async function handlePasteSavePrint() {
        if (!state.lastPaste || !state.lastPaste.items.length) return;
        const btns = [$('btnPasteToCart'), $('btnPasteSavePrint')];
        btns.forEach(b => { b.disabled = true; });
        try {
            applyParsedToCart(state.lastPaste);
            closeSheets();
            await saveOrder({ printAfter: true });
        } finally {
            const enabled = !!(state.lastPaste && state.lastPaste.items.length);
            setPasteButtons(enabled);
        }
    }

    async function handlePasteFromClipboard() {
        try {
            const t = await navigator.clipboard.readText();
            if (t && t.trim()) {
                $('pasteText').value = t;
                renderPastePreview();
            } else {
                $('pasteMsg').textContent = 'No hay nada copiado. Copiá el pedido de WhatsApp y volvé a intentar.';
            }
        } catch (e) {
            $('pasteMsg').textContent = 'No pude leer el portapapeles. Tocá el cuadro de texto, mantené apretado y elegí Pegar.';
        }
    }

    /* ==================== ELEGIR CLIENTE ==================== */
    function renderCustomerPicker() {
        const q = norm($('customerPickerSearch').value);
        const list = state.customers
            .filter(c => c.active !== false)
            .filter(c => !q || norm(c.name).includes(q) || norm(c.phone || '').includes(q))
            .slice()
            .sort((a, b) => byName(a.name, b.name));
        if (!list.length) {
            $('customerPickerList').innerHTML = `<div class="empty-inline">No hay clientes activos que coincidan.</div>`;
            return;
        }
        $('customerPickerList').innerHTML = list.map(c => `
            <button type="button" class="mini-item" data-pick-customer="${esc(c.id)}" style="width:100%;text-align:left">
                <div class="mi-main">
                    <strong>${esc(c.name)}</strong>
                    <small>${esc([c.phone, c.address].filter(Boolean).join(' · ') || 'Sin teléfono')}</small>
                </div>
                <div class="mi-side">Elegir</div>
            </button>`).join('');
    }

    function openCustomerPicker() {
        $('customerPickerSearch').value = '';
        renderCustomerPicker();
        openSheet('customerPickerSheet');
    }

    function pickCustomer(id) {
        const c = state.customers.find(x => x.id === id);
        if (!c) return;
        $('cartCustomer').value = c.name;
        $('cartPhone').value = c.phone || '';
        syncCartCustomerUI();
        closeSheets();
        toast('Cliente: ' + c.name, 'ok');
    }


    /* ==================== PEDIDOS GUARDADOS ==================== */
    async function loadOrders() {
        const { data, error } = await db.from('orders')
            .select('id,order_number,customer_id,customer_name,status,notes,total,delivery_date,created_at,updated_at,order_items(id,product_id,product_name,category,flavor,quantity,unit_price,subtotal)')
            .order('created_at', { ascending: false })
            .limit(300);
        if (error) throw error;
        state.orders = data || [];
        state.ordersLoaded = true;
        renderOrders();
    }

    function orderItemText(it) {
        const kg = itemIsKilo(it);
        const q = kg ? fmtQty(it.quantity) + ' kg' : 'x' + fmtQty(it.quantity);
        return `<b>${esc(q)}</b> ${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''} <span class="meta">($${money(it.subtotal)})</span>`;
    }

    function renderOrders() {
        const q = norm($('ordersSearch').value);
        const all = state.orders;

        // Chips de estado con contadores.
        const countFor = st => all.filter(o => o.status === st).length;
        let chips = `<button class="chip ${state.ordersStatus === 'todos' ? 'active' : ''}" type="button" data-order-status="todos">Todos (${all.length})</button>`;
        STATUS_KEYS.forEach(s => {
            chips += `<button class="chip ${state.ordersStatus === s ? 'active' : ''}" type="button" data-order-status="${s}">${esc(STATUS[s].label)} (${countFor(s)})</button>`;
        });
        $('ordersStatusChips').innerHTML = chips;

        const filtered = all.filter(o => {
            if (state.ordersStatus !== 'todos' && o.status !== state.ordersStatus) return false;
            if (!q) return true;
            return norm(o.customer_name || '').includes(q) || String(o.order_number || '').includes(q.replace('#', '')) || norm(o.notes || '').includes(q);
        });
        const totalVal = round2(filtered.filter(o => o.status !== 'cancelado').reduce((s, o) => s + Number(o.total || 0), 0));
        $('ordersSummary').textContent = `${filtered.length} pedido${filtered.length === 1 ? '' : 's'} · Total (sin cancelados): $${money(totalVal)}`;

        if (!filtered.length) {
            $('ordersList').innerHTML = `<div class="empty-inline">${all.length ? 'No hay pedidos que coincidan con el filtro.' : 'Todavía no hay pedidos guardados. Armá uno desde la pestaña Pedidos.'}</div>`;
            return;
        }

        $('ordersList').innerHTML = filtered.map(o => {
            const st = STATUS[o.status] || { label: o.status, cls: '' };
            const items = o.order_items || [];
            const canEdit = !FINAL_STATUS.includes(o.status) || state.isAdmin;
            return `
            <article class="order-card" data-order-id="${esc(o.id)}">
                <div class="order-top">
                    <div class="order-main">
                        <div><span class="order-num">#${esc(o.order_number)}</span> <span class="order-customer">${esc(o.customer_name || 'Cliente')}</span></div>
                        <div class="meta">${esc(dateTimeFmt(o.created_at))}${o.delivery_date ? ' · Entrega: ' + esc(dateFmt(o.delivery_date)) : ''} · ${items.length} ítem${items.length === 1 ? '' : 'es'}</div>
                        <div style="margin-top:5px"><span class="pill ${st.cls}">${esc(st.label)}</span></div>
                    </div>
                    <div class="order-right">
                        <span class="money">$${money(o.total)}</span>
                    </div>
                </div>
                <div class="order-items">
                    ${items.length ? items.map(it => `<div class="order-item-line">${orderItemText(it)}</div>`).join('') : '<span class="meta">Sin ítems</span>'}
                </div>
                ${o.notes ? `<div class="order-note">📝 ${esc(o.notes)}</div>` : ''}
                <div class="order-actions">
                    <select class="status-select" data-order-status-select="${esc(o.id)}" aria-label="Cambiar estado">
                        ${STATUS_KEYS.map(s => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${esc(STATUS[s].label)}</option>`).join('')}
                    </select>
                    <button class="mini-btn2" type="button" data-order-act="edit" ${canEdit ? '' : 'disabled title="Solo el administrador puede editar pedidos entregados o cancelados"'}>✏️ Editar</button>
                    <button class="mini-btn2" type="button" data-order-act="print">🖨️ Imprimir</button>
                    <button class="mini-btn2" type="button" data-order-act="wa">📱 WhatsApp</button>
                    <button class="mini-btn2" type="button" data-order-act="copy">📋 Copiar</button>
                </div>
            </article>`;
        }).join('');
    }

    async function changeOrderStatus(id, status, selectEl) {
        const order = state.orders.find(o => o.id === id);
        if (!order || order.status === status) return;
        if (selectEl) selectEl.disabled = true;
        try {
            const { error } = await db.rpc('lf_set_order_status', { p_id: id, p_status: status });
            if (error) throw error;
            order.status = status;
            toast(`Pedido #${order.order_number}: ${STATUS[status] ? STATUS[status].label : status}`, 'ok');
            renderOrders();
        } catch (e) {
            console.error(e);
            toast('No se pudo cambiar el estado: ' + errText(e), 'err', 5000);
            renderOrders();
        }
    }

    function handleOrderAction(action, order) {
        if (!order) return;
        if (action === 'edit') startEditOrder(order);
        else if (action === 'print') printOrderTicket(order);
        else if (action === 'wa') openWhatsapp(buildOrderMessage(order));
        else if (action === 'copy') copyText(buildOrderMessage(order)).then(ok => toast(ok ? 'Pedido copiado ✅' : 'No se pudo copiar.', ok ? 'ok' : 'err'));
    }

    function startEditOrder(order) {
        if (!order) return;
        if (FINAL_STATUS.includes(order.status) && !state.isAdmin) {
            toast('Solo el administrador puede editar pedidos entregados o cancelados.', 'err');
            return;
        }
        state.cart = [];
        state.libreSeq = 0;
        (order.order_items || order.items || []).forEach(it => {
            const p = it.product_id ? productById(it.product_id) : null;
            const qty = Number(it.quantity) || 0;
            const pu = Number(it.unit_price) || 0;
            const flavor = it.flavor || null;
            const flavorOk = !p || !p.has_flavors || !flavor || activeFlavors().some(f => f.name === flavor);
            if (p && p.active && flavorOk) {
                const line = makeProductLine(p, flavor, qty, pu);
                const existing = findLine(line.key);
                if (existing) existing.qty = isKiloLine(existing) ? round3(existing.qty + qty) : Math.round(existing.qty + qty);
                else state.cart.push(line);
            } else {
                state.cart.push(makeFreeLine({
                    product_name: it.product_name,
                    flavor,
                    category: it.category || (p ? p.category : CATEGORY_FALLBACK),
                    unit: (p && isKiloProduct(p)) ? 'kg' : 'unidad',
                    qty,
                    unit_price: pu
                }));
            }
        });
        state.editingOrder = order;
        const cust = customerById(order.customer_id);
        $('cartCustomer').value = order.customer_name || (cust ? cust.name : '');
        $('cartPhone').value = cust && cust.phone ? cust.phone : '';
        $('cartDelivery').value = order.delivery_date || '';
        $('cartNotes').value = order.notes || '';
        syncCartCustomerUI();
        closeSheets();
        switchView('pedidos');
        renderEditBanner();
        afterCartChange();
        openCart();
        toast(`Editando pedido #${order.order_number}`);
    }

    function cancelEditOrder() {
        if (!state.editingOrder) return;
        const num = state.editingOrder.order_number;
        state.editingOrder = null;
        clearCart();
        resetCartCustomerFields();
        renderEditBanner();
        closeCart();
        toast(`Edición del pedido #${num} cancelada`);
    }

    /* ==================== CLIENTES ==================== */
    function renderCustomers() {
        const q = norm($('customersSearch').value);
        const filter = state.customersFilter;
        $$('#customersFilterChips .chip').forEach(ch => ch.classList.toggle('active', ch.dataset.customerFilter === filter));

        const list = state.customers
            .filter(c => {
                if (filter === 'active') return c.active !== false;
                if (filter === 'inactive') return c.active === false;
                return true;
            })
            .filter(c => !q || norm(c.name).includes(q) || norm(c.phone || '').includes(q) || norm(c.address || '').includes(q))
            .slice()
            .sort((a, b) => byName(a.name, b.name));

        if (!list.length) {
            const txt = state.customers.length ? 'No hay clientes que coincidan con la búsqueda.' : 'Todavía no hay clientes. Podés agregarlos acá o se crean solos al guardar un pedido.';
            $('customersList').innerHTML = `<div class="empty-inline">${txt}</div>`;
            return;
        }

        $('customersList').innerHTML = list.map(c => {
            const initial = (c.name || '?').trim().charAt(0).toUpperCase() || '?';
            const metaParts = [c.phone, c.address].filter(Boolean).join(' · ');
            return `
            <div class="person-card" data-customer-id="${esc(c.id)}">
                <div class="person-main">
                    <div class="person-avatar">${esc(initial)}</div>
                    <div style="min-width:0">
                        <strong>${esc(c.name)}</strong>
                        <div class="meta">${esc(metaParts || 'Sin teléfono ni dirección')}</div>
                        ${c.notes ? `<div class="meta">📝 ${esc(c.notes)}</div>` : ''}
                        ${c.active === false ? `<div style="margin-top:5px"><span class="pill bad">Inactivo</span></div>` : ''}
                    </div>
                </div>
                <div class="card-actions">
                    <button class="mini-btn2" type="button" data-customer-act="edit">✏️ Editar</button>
                    <button class="mini-btn2" type="button" data-customer-act="toggle">${c.active === false ? 'Reactivar' : 'Desactivar'}</button>
                    ${state.isAdmin ? `<button class="mini-btn2 danger-soft" type="button" data-customer-act="delete">Eliminar</button>` : ''}
                </div>
            </div>`;
        }).join('');
    }

    function openCustomerSheet(customer) {
        $('customerForm').reset();
        const msg = $('customerFormMsg');
        msg.textContent = '';
        msg.classList.remove('error');
        if (customer) {
            $('customerFormTitle').textContent = 'Editar cliente';
            $('customerId').value = customer.id;
            $('customerName').value = customer.name || '';
            $('customerPhone').value = customer.phone || '';
            $('customerAddress').value = customer.address || '';
            $('customerNotes').value = customer.notes || '';
        } else {
            $('customerFormTitle').textContent = 'Agregar cliente';
            $('customerId').value = '';
        }
        openSheet('customerSheet');
        setTimeout(() => { try { $('customerName').focus(); } catch (_) { } }, 260);
    }

    async function handleCustomerSubmit(e) {
        e.preventDefault();
        const msg = $('customerFormMsg');
        msg.classList.remove('error');
        msg.textContent = '';
        const id = $('customerId').value;
        const name = $('customerName').value.trim();
        if (!name) {
            msg.classList.add('error');
            msg.textContent = 'Escribí el nombre del cliente.';
            $('customerName').focus();
            return;
        }
        const payload = {
            name,
            phone: $('customerPhone').value.trim() || null,
            address: $('customerAddress').value.trim() || null,
            notes: $('customerNotes').value.trim() || null
        };
        const btn = $('btnSaveCustomer');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            if (id) {
                const { error } = await db.from('customers').update(payload).eq('id', id);
                if (error) throw error;
            } else {
                const { error } = await db.from('customers').insert(payload);
                if (error) throw error;
            }
            await loadCustomers();
            renderCustomers();
            if (id && norm($('cartCustomer').value) === norm(name)) {
                $('cartCustomer').value = name;
                if (payload.phone) $('cartPhone').value = payload.phone;
                syncCartCustomerUI();
            }
            closeSheets();
            toast(id ? 'Cliente actualizado' : 'Cliente agregado', 'ok');
        } catch (err) {
            console.error(err);
            msg.classList.add('error');
            msg.textContent = 'No se pudo guardar: ' + errText(err);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function toggleCustomer(c) {
        const makeActive = c.active === false;
        const { error } = await db.from('customers').update({ active: makeActive }).eq('id', c.id);
        if (error) throw error;
        await loadCustomers();
        renderCustomers();
        toast(makeActive ? 'Cliente reactivado' : 'Cliente desactivado', 'ok');
    }

    async function deleteCustomer(c) {
        if (!confirm(`¿Eliminar a ${c.name}? Solo se puede si no tiene pedidos asociados.`)) return;
        const { error } = await db.from('customers').delete().eq('id', c.id);
        if (error) {
            if (error.code === '23503') toast('No se puede eliminar: tiene pedidos asociados. Podés desactivarlo.', 'err', 5000);
            else toast('No se pudo eliminar: ' + errText(error), 'err', 5000);
            return;
        }
        await loadCustomers();
        renderCustomers();
        toast('Cliente eliminado', 'ok');
    }

    /* ==================== HISTORIAL ==================== */
    function prepareHistory() {
        const sel = $('historyCustomer');
        const current = sel.value;
        const list = state.customers.slice().sort((a, b) => byName(a.name, b.name));
        sel.innerHTML = `<option value="">Todos los clientes</option>` + list.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.active === false ? ' (inactivo)' : ''}</option>`).join('');
        if (current && list.some(c => c.id === current)) sel.value = current;
        if (!$('historyFrom').value) $('historyFrom').value = addDaysISO(todayISO(), -30);
        if (!$('historyTo').value) $('historyTo').value = todayISO();
    }

    function historyRange() {
        const from = $('historyFrom').value;
        const to = $('historyTo').value;
        if (!from || !to) { toast('Elegí las fechas "desde" y "hasta".', 'err'); return null; }
        if (from > to) { toast('La fecha "desde" no puede ser posterior a "hasta".', 'err'); return null; }
        return { from, to };
    }

    async function runHistorySearch() {
        const r = historyRange();
        if (!r) return;
        const box = $('historyResult');
        box.innerHTML = `<div class="empty-inline">Buscando pedidos…</div>`;
        try {
            let query = db.from('orders')
                .select('id,order_number,customer_id,customer_name,status,notes,total,delivery_date,created_at,order_items(product_name,flavor,quantity,unit_price,subtotal,category)')
                .gte('created_at', r.from + 'T00:00:00-03:00')
                .lte('created_at', r.to + 'T23:59:59.999-03:00')
                .order('created_at', { ascending: false })
                .limit(500);
            const cust = $('historyCustomer').value;
            if (cust) query = query.eq('customer_id', cust);
            const st = $('historyStatus').value;
            if (st) query = query.eq('status', st);
            const { data, error } = await query;
            if (error) throw error;
            const rows = data || [];
            if (!rows.length) {
                box.innerHTML = `<div class="empty-inline">No hay pedidos en ese período con esos filtros.</div>`;
                return;
            }
            const totalVal = round2(rows.filter(o => o.status !== 'cancelado').reduce((s, o) => s + Number(o.total || 0), 0));
            let h = `<div class="sales-head"><h3>Pedidos del ${esc(dateFmt(r.from))} al ${esc(dateFmt(r.to))}</h3><span class="sales-total">${rows.length} pedido${rows.length === 1 ? '' : 's'} · $${money(totalVal)}</span></div>`;
            h += `<div class="table-wrap"><table class="data-table"><thead><tr><th>N°</th><th>Fecha</th><th>Cliente</th><th>Estado</th><th>Detalle</th><th class="num">Total</th></tr></thead><tbody>`;
            rows.forEach(o => {
                const stMeta = STATUS[o.status] || { label: o.status, cls: '' };
                const items = (o.order_items || []).map(it => `<div class="cat">${esc(fmtQty(it.quantity))} × ${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''}</div>`).join('');
                h += `<tr>
                    <td><b>#${esc(o.order_number)}</b></td>
                    <td style="white-space:nowrap">${esc(dateTimeFmt(o.created_at))}</td>
                    <td>${esc(o.customer_name || '')}</td>
                    <td><span class="pill ${stMeta.cls}">${esc(stMeta.label)}</span></td>
                    <td>${items || '<span class="cat">—</span>'}${o.notes ? `<div class="cat">📝 ${esc(o.notes)}</div>` : ''}</td>
                    <td class="num"><b>$${money(o.total)}</b></td>
                </tr>`;
            });
            h += `</tbody></table></div>`;
            box.innerHTML = h;
        } catch (e) {
            console.error(e);
            box.innerHTML = `<div class="empty-inline" style="color:#ffb3b5">No se pudo buscar: ${esc(errText(e))}</div>`;
        }
    }

    async function runSalesReport() {
        const r = historyRange();
        if (!r) return;
        const box = $('salesResult');
        box.innerHTML = `<div class="empty-inline">Calculando ventas entregadas…</div>`;
        try {
            const cust = $('historyCustomer').value;
            const { data, error } = await db.rpc('lf_sales_report', {
                p_from: r.from, p_to: r.to, p_customer: cust || null, p_product: null
            });
            if (error) throw error;
            const rows = data || [];
            const title = `Ventas entregadas del ${dateFmt(r.from)} al ${dateFmt(r.to)}`;
            if (!rows.length) {
                box.innerHTML = `<div class="sales-head"><h3>${esc(title)}</h3></div><div class="empty-inline">No hay pedidos entregados en ese período${cust ? ' para ese cliente' : ''}.</div>`;
                return;
            }
            const totalVal = round2(rows.reduce((s, x) => s + Number(x.total || 0), 0));
            let h = `<div class="sales-head"><h3>${esc(title)}</h3><span class="sales-total">Total $${money(totalVal)}</span></div>`;
            h += `<div class="table-wrap"><table class="data-table"><thead><tr><th>Categoría</th><th>Producto</th><th>Sabor</th><th class="num">Cantidad</th><th class="num">Total</th></tr></thead><tbody>`;
            const ordered = rows.slice().sort((a, b) => ((Number(categorySortIndex(a.category)) - Number(categorySortIndex(b.category))) || byName(a.product_name, b.product_name) || byName(a.flavor || '', b.flavor || '')));
            ordered.forEach(x => {
                h += `<tr>
                    <td class="cat">${esc(x.category || '')}</td>
                    <td>${esc(x.product_name || '')}</td>
                    <td class="cat">${esc(x.flavor || '—')}</td>
                    <td class="num">${fmtQty(x.cantidad)}</td>
                    <td class="num"><b>$${money(x.total)}</b></td>
                </tr>`;
            });
            h += `</tbody></table></div>`;
            box.innerHTML = h;
        } catch (e) {
            console.error(e);
            box.innerHTML = `<div class="empty-inline" style="color:#ffb3b5">No se pudo calcular el reporte: ${esc(errText(e))}</div>`;
        }
    }

    /* ==================== CATÁLOGO (ADMIN) ==================== */
    function renderCatalog() {
        if (!state.isAdmin) return;
        const q = norm($('catalogSearch').value);
        const filter = $('catalogFilter').value || state.catalogFilter;
        state.catalogFilter = filter;

        const list = state.products
            .filter(p => filter === 'all' ? true : filter === 'inactive' ? !p.active : p.active)
            .filter(p => !q || norm(p.name).includes(q) || norm(p.category).includes(q));

        $('catalogList').innerHTML = list.length ? list.map(p => `
            <div class="catalog-row" data-product-id="${esc(p.id)}">
                ${p.image
                    ? `<img class="catalog-thumb" src="${esc(CONFIG.IMG_BASE + p.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`
                    : `<div class="catalog-thumb ph">🧀</div>`}
                <div class="cr-main">
                    <strong>${esc(p.name)} ${p.active ? '' : '<span class="pill bad">Inactivo</span>'}</strong>
                    <small>${esc(p.category)} · ${p.has_flavors ? 'con sabores' : 'sin sabores'}${p.active ? '' : ' · oculto en Pedidos'}</small>
                </div>
                <div class="cr-right">
                    <span class="cr-price ${p.price == null ? 'noprice' : ''}">${p.price == null ? 'Sin precio' : '$' + money(p.price) + (isKiloProduct(p) ? ' / kg' : '')}</span>
                    <div class="cr-actions">
                        <button class="mini-btn2" type="button" data-product-act="edit" data-pid="${esc(p.id)}">✏️ Editar</button>
                        <button class="mini-btn2 ${p.active ? 'danger-soft' : ''}" type="button" data-product-act="toggle" data-pid="${esc(p.id)}">${p.active ? 'Ocultar' : 'Activar'}</button>
                    </div>
                </div>
            </div>`).join('') : `<div class="empty-inline">${q ? 'No hay productos que coincidan con la búsqueda.' : 'No hay productos en este filtro.'}</div>`;

        const cats = state.categories.slice().sort((a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0)) || byName(a.name, b.name));
        $('catalogCategories').innerHTML = cats.map(c => `
            <span class="tag ${c.active ? '' : 'off'}">
                ${esc(c.name)}
                <button type="button" data-category-toggle="${esc(c.id)}">${c.active ? 'Ocultar' : 'Activar'}</button>
                <button type="button" data-category-delete="${esc(c.id)}" title="Eliminar categoría">✕</button>
            </span>`).join('') || '<span class="hint">Sin categorías.</span>';

        const flavs = state.flavors.slice().sort((a, b) => (flavorIndex(a.name) - flavorIndex(b.name)) || byName(a.name, b.name));
        $('catalogFlavors').innerHTML = flavs.map(f => `
            <span class="tag ${f.active ? '' : 'off'}">
                ${esc(f.name)}
                <button type="button" data-flavor-toggle="${esc(f.id)}">${f.active ? 'Ocultar' : 'Activar'}</button>
                <button type="button" data-flavor-delete="${esc(f.id)}" title="Eliminar sabor">✕</button>
            </span>`).join('') || '<span class="hint">Sin sabores.</span>';
    }

    async function refreshCatalogUI() {
        await loadCatalog();
        renderPOS();
        renderCatalog();
        populateExtraProductSelect();
        if (state.flavorBaseId && $('flavorsSheet').classList.contains('open')) renderFlavors();
    }

    function openProductSheet(product) {
        $('productForm').reset();
        const msg = $('productFormMsg');
        msg.textContent = '';
        msg.classList.remove('error');

        const cats = state.categories.slice().sort((a, b) => ((Number(a.sort) || 0) - (Number(b.sort) || 0)) || byName(a.name, b.name));
        $('productCategory').innerHTML = cats.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.active ? '' : ' (inactiva)'}</option>`).join('');

        const unitSel = $('productUnit');
        const units = ['unidad', 'kg', 'bolsa', 'bandeja', 'litro'];
        if (product && product.unit && !units.includes(product.unit)) units.push(product.unit);
        unitSel.innerHTML = units.map(u => `<option value="${esc(u)}">${u === 'kg' ? 'Kg (precio por kilo)' : u.charAt(0).toUpperCase() + u.slice(1)}</option>`).join('');

        if (product) {
            $('productFormTitle').textContent = 'Editar producto';
            $('productId').value = product.id;
            $('productName').value = product.name || '';
            $('productCategory').value = product.category_id;
            $('productPrice').value = product.price == null ? '' : product.price;
            $('productUnit').value = product.unit || 'unidad';
            $('productImage').value = product.image || '';
            $('productHasFlavors').checked = !!product.has_flavors;
        } else {
            $('productFormTitle').textContent = 'Agregar producto';
            $('productId').value = '';
            $('productUnit').value = 'unidad';
        }
        openSheet('productSheet');
        setTimeout(() => { try { $('productName').focus(); } catch (_) { } }, 260);
    }

    async function handleProductSubmit(e) {
        e.preventDefault();
        const msg = $('productFormMsg');
        msg.classList.remove('error');
        msg.textContent = '';
        const id = $('productId').value;
        const name = $('productName').value.trim();
        const categoryId = $('productCategory').value;
        const priceRaw = $('productPrice').value.trim();
        if (!name) { msg.classList.add('error'); msg.textContent = 'Escribí el nombre del producto.'; return; }
        if (!categoryId) { msg.classList.add('error'); msg.textContent = 'Elegí una categoría.'; return; }
        let price = null;
        if (priceRaw !== '') {
            price = Number(priceRaw.replace(',', '.'));
            if (!isFinite(price) || price < 0) { msg.classList.add('error'); msg.textContent = 'El precio no es válido.'; return; }
        }
        const payload = {
            name,
            category_id: categoryId,
            price,
            unit: $('productUnit').value || 'unidad',
            image: $('productImage').value.trim().toLowerCase() || null,
            has_flavors: $('productHasFlavors').checked,
            active: true
        };
        const btn = $('btnSaveProduct');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            let error;
            if (id) ({ error } = await db.from('products').update(payload).eq('id', id));
            else ({ error } = await db.from('products').insert(payload));
            if (error) throw error;
            await refreshCatalogUI();
            closeSheets();
            toast(id ? 'Producto actualizado' : 'Producto agregado', 'ok');
        } catch (err) {
            console.error(err);
            msg.classList.add('error');
            if (err && err.code === '23505') msg.textContent = 'Ya existe un producto con ese nombre.';
            else msg.textContent = 'No se pudo guardar: ' + errText(err);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function toggleProduct(pid) {
        const p = productById(pid);
        if (!p) return;
        const { error } = await db.from('products').update({ active: !p.active }).eq('id', pid);
        if (error) throw error;
        await refreshCatalogUI();
        toast(!p.active ? 'Producto visible en Pedidos' : 'Producto oculto en Pedidos', 'ok');
    }

    async function addCategory() {
        const input = $('newCategoryName');
        const name = input.value.trim();
        if (!name) { toast('Escribí el nombre de la categoría.', 'err'); return; }
        if (state.categories.some(c => norm(c.name) === norm(name))) { toast('Esa categoría ya existe.', 'err'); return; }
        const maxSort = state.categories.reduce((m, c) => Math.max(m, Number(c.sort) || 0), 0);
        const { error } = await db.from('categories').insert({ name, sort: maxSort + 1, active: true });
        if (error) throw error;
        input.value = '';
        await refreshCatalogUI();
        toast('Categoría agregada', 'ok');
    }

    async function toggleCategory(id) {
        const c = state.categories.find(x => x.id === id);
        if (!c) return;
        const { error } = await db.from('categories').update({ active: !c.active }).eq('id', id);
        if (error) throw error;
        await refreshCatalogUI();
        toast(!c.active ? 'Categoría visible' : 'Categoría oculta', 'ok');
    }

    async function deleteCategory(id) {
        const c = state.categories.find(x => x.id === id);
        if (!c) return;
        if (!confirm(`¿Eliminar la categoría "${c.name}"? Solo se puede si no tiene productos.`)) return;
        const { error } = await db.from('categories').delete().eq('id', id);
        if (error) {
            if (error.code === '23503') toast('No se puede eliminar: tiene productos asociados.', 'err', 4500);
            else toast('No se pudo eliminar: ' + errText(error), 'err', 4500);
            return;
        }
        await refreshCatalogUI();
        toast('Categoría eliminada', 'ok');
    }

    async function addFlavor() {
        const input = $('newFlavorName');
        const name = input.value.trim();
        if (!name) { toast('Escribí el nombre del sabor.', 'err'); return; }
        if (state.flavors.some(f => norm(f.name) === norm(name))) { toast('Ese sabor ya existe.', 'err'); return; }
        const { error } = await db.from('flavors').insert({ name, active: true });
        if (error) throw error;
        input.value = '';
        await refreshCatalogUI();
        toast('Sabor agregado', 'ok');
    }

    async function toggleFlavor(id) {
        const f = state.flavors.find(x => x.id === id);
        if (!f) return;
        const { error } = await db.from('flavors').update({ active: !f.active }).eq('id', id);
        if (error) throw error;
        await refreshCatalogUI();
        toast(!f.active ? 'Sabor visible' : 'Sabor oculto', 'ok');
    }

    async function deleteFlavor(id) {
        const f = state.flavors.find(x => x.id === id);
        if (!f) return;
        if (!confirm(`¿Eliminar el sabor "${f.name}"? Los pedidos viejos no se modifican.`)) return;
        const { error } = await db.from('flavors').delete().eq('id', id);
        if (error) { toast('No se pudo eliminar: ' + errText(error), 'err', 4500); return; }
        await refreshCatalogUI();
        toast('Sabor eliminado', 'ok');
    }


    /* ==================== PRODUCCIÓN ==================== */
    function prodSum(arr) { return arr.reduce((s, n) => s + (Number(n) || 0), 0); }

    function prodDatos() {
        const disp = state.prod.tachos * POR_TACHO;
        const chicos = prodSum(state.prod.sabores);
        const nG = prodSum(state.prod.grandes);
        const g = nG * CHICOS_POR_GRANDE;
        const nM = prodSum(state.prod.medianos);
        const m = nM * CHICOS_POR_MEDIANO;
        const nB = prodSum(state.prod.barras);
        const b = nB * CHICOS_POR_BARRA;
        return { disp, chicos, nM, m, nG, g, nB, b, resta: disp - chicos - m - g - b };
    }

    function prodVacia(d) { return d.chicos === 0 && d.nM === 0 && d.nG === 0 && d.nB === 0; }

    function prodCtl(el, getter, setter) {
        el.innerHTML = '<button type="button" aria-label="Restar">−</button><input type="number" inputmode="numeric" min="0"><button type="button" aria-label="Sumar">+</button>';
        const minus = el.children[0], inp = el.children[1], plus = el.children[2];
        inp.value = getter();
        const apply = v => {
            const n = Math.max(0, Math.round(Number(v) || 0));
            setter(n);
            inp.value = n;
            prodCalc();
        };
        minus.addEventListener('click', () => apply(getter() - 1));
        plus.addEventListener('click', () => apply(getter() + 1));
        inp.addEventListener('input', () => {
            const n = Math.max(0, parseInt(inp.value, 10) || 0);
            setter(n);
            prodCalc();
        });
        inp.addEventListener('focus', () => inp.select());
    }

    function renderProdControls() {
        prodCtl($('ctl-tachos'), () => state.prod.tachos, n => { state.prod.tachos = n; });
        const build = (boxId, labels, getArr) => {
            const box = $(boxId);
            if (!box) return;
            box.innerHTML = '';
            labels.forEach((label, idx) => {
                const row = document.createElement('div');
                row.className = 'prow';
                row.innerHTML = `<div class="lbl">${esc(label)}</div><div class="pctl"></div>`;
                box.appendChild(row);
                prodCtl(row.querySelector('.pctl'), () => getArr()[idx], n => { getArr()[idx] = n; });
            });
        };
        build('pSabores', SABORES, () => state.prod.sabores);
        build('pGrandes', SABORES_GRANDES, () => state.prod.grandes);
        build('pMedianos', SABORES, () => state.prod.medianos);
        build('pBarras', SABORES_BARRAS, () => state.prod.barras);
    }

    function initProductionUI() {
        $('prodDate').value = state.prodDate || todayISO();
        renderProdControls();
        prodCalc();
        updateProdDateLabel();
    }

    function prodCalc() {
        const d = prodDatos();
        const set = (id, val) => { const el = $(id); if (el) el.textContent = fmtQty(val); };
        set('pDisponibles', d.disp);
        set('pTotalChicos', d.chicos);
        set('pTotalGrandes', d.nG);
        set('pTotalMedianos', d.nM);
        set('pTotalBarras', d.nB);
        set('c-disp', d.disp);
        set('c-chicos', d.chicos);
        set('c-grandes', d.g);
        set('c-medianos', d.m);
        set('c-barras', d.b);
        const r = $('pResultado');
        if (!r) return;
        if (d.resta >= 0) {
            r.className = 'res ok';
            r.textContent = `Quedan ${fmtQty(d.resta)} quesos chicos sin asignar`;
        } else {
            r.className = 'res mal';
            r.textContent = `Faltan ${fmtQty(Math.abs(d.resta))} quesos chicos`;
        }
    }

    function updateProdDateLabel() {
        const el = $('prodDateLabel');
        if (!el) return;
        const date = $('prodDate').value || state.prodDate || todayISO();
        el.textContent = dateLong(date) + (state.prodDay ? ' · con producción guardada' : ' · sin producción guardada');
    }

    function userNotesFromDay(notes) {
        let tachos = 0;
        const out = [];
        String(notes || '').split(/\r?\n/).forEach(line => {
            const m = line.match(/^\s*Tachos:\s*(\d+)\s*$/i);
            if (m) tachos = parseInt(m[1], 10) || 0;
            else out.push(line);
        });
        return { tachos, notes: out.join('\n').trim() };
    }

    function buildProdNotes() {
        const userNotes = $('prodNotes').value.trim();
        const base = `Tachos: ${state.prod.tachos || 0}`;
        return userNotes ? base + '\n' + userNotes : base;
    }

    function resetProdFromDay(day, items) {
        state.prod.tachos = 0;
        state.prod.sabores = SABORES.map(() => 0);
        state.prod.medianos = SABORES.map(() => 0);
        state.prod.grandes = SABORES_GRANDES.map(() => 0);
        state.prod.barras = SABORES_BARRAS.map(() => 0);

        const notesInfo = userNotesFromDay(day ? day.notes : '');
        state.prod.tachos = notesInfo.tachos;
        $('prodNotes').value = notesInfo.notes;

        (items || []).filter(it => it.source === 'calculadora').forEach(it => {
            const fname = it.flavor || 'Natural';
            const label = PROD_FLAVOR_LABEL[fname] || fname;
            const pn = norm(it.product_name);
            const q = Number(it.quantity) || 0;
            if (pn === norm(PROD_ROLES.chicos.product)) {
                const i = SABORES.indexOf(label);
                if (i >= 0) state.prod.sabores[i] += q;
            } else if (pn === norm(PROD_ROLES.medianos.product)) {
                const i = SABORES.indexOf(label);
                if (i >= 0) state.prod.medianos[i] += q;
            } else if (pn === norm(PROD_ROLES.grandes.product)) {
                const i = SABORES_GRANDES.indexOf(label);
                if (i >= 0) state.prod.grandes[i] += q;
            } else if (pn === norm(PROD_ROLES.barras.product)) {
                const i = SABORES_BARRAS.indexOf(label);
                if (i >= 0) state.prod.barras[i] += q;
            }
        });
    }

    function calcItemsFromState() {
        const dbFlavor = label => PROD_FLAVOR_DB[label] || label;
        const items = [];
        const add = (roleKey, label, qty) => {
            if (!(qty > 0)) return;
            const role = PROD_ROLES[roleKey];
            const prod = state.products.find(p => norm(p.name) === norm(role.product));
            items.push({
                product_id: prod ? prod.id : null,
                product_name: role.product,
                category: prod ? prod.category : 'Quesos',
                flavor: dbFlavor(label),
                quantity: Number(qty),
                unit: role.unit,
                source: 'calculadora'
            });
        };
        SABORES.forEach((label, i) => {
            add('chicos', label, state.prod.sabores[i]);
            add('medianos', label, state.prod.medianos[i]);
        });
        SABORES_GRANDES.forEach((label, i) => add('grandes', label, state.prod.grandes[i]));
        SABORES_BARRAS.forEach((label, i) => add('barras', label, state.prod.barras[i]));
        return items;
    }

    function prodItemSelect() {
        return db.from('production_items').select('id,product_id,product_name,category,flavor,quantity,unit,done,source')
            .order('source', { ascending: false })
            .order('product_name', { ascending: true })
            .order('flavor', { ascending: true });
    }

    async function loadProductionDay(date) {
        state.prodDate = date;
        const { data: day, error } = await db.from('production_days')
            .select('id,production_date,notes,created_by,created_at')
            .eq('production_date', date)
            .maybeSingle();
        if (error) throw error;
        let items = [];
        if (day) {
            const r = await prodItemSelect().eq('production_day_id', day.id);
            if (r.error) throw r.error;
            items = r.data || [];
        }
        state.prodDay = day || null;
        state.prodItems = items;
        resetProdFromDay(day, items);
        renderProdControls();
        prodCalc();
        renderProdLoaded();
        updateProdDateLabel();
    }

    async function refreshProdItemsOnly() {
        if (!state.prodDay) {
            state.prodItems = [];
            renderProdLoaded();
            return;
        }
        const r = await prodItemSelect().eq('production_day_id', state.prodDay.id);
        if (r.error) throw r.error;
        state.prodItems = r.data || [];
        renderProdLoaded();
    }

    function renderProdLoaded() {
        const box = $('prodLoadedList');
        if (!box) return;
        const day = state.prodDay;
        const items = state.prodItems || [];
        if (!day) {
            box.className = 'empty show';
            box.textContent = 'No hay producción guardada para esta fecha.';
            return;
        }
        const notesInfo = userNotesFromDay(day.notes || '');
        let h = '';
        if (notesInfo.tachos) {
            h += `<div class="noticebox" style="margin-bottom:10px">🥛 <b>Tachos: ${notesInfo.tachos}</b> · rinden ${notesInfo.tachos * POR_TACHO} quesos chicos</div>`;
        }
        if (notesInfo.notes) h += `<div class="order-note" style="margin-bottom:10px">📝 ${esc(notesInfo.notes)}</div>`;
        if (!items.length) {
            box.className = '';
            box.innerHTML = h + `<div class="empty-inline">Sin elaboraciones cargadas para esta fecha.</div>`;
            return;
        }
        h += items.map(it => {
            const q = Number(it.quantity) || 0;
            const src = it.source === 'calculadora'
                ? '<span class="src-pill calc">Calculadora</span>'
                : '<span class="src-pill">Manual</span>';
            return `
            <div class="prod-item ${it.done ? 'done' : ''}" data-prod-item-id="${esc(it.id)}">
                <div class="pi-main">
                    <strong>${esc(it.product_name)}${it.flavor ? ' · ' + esc(it.flavor) : ''}</strong>
                    <small>${fmtQty(q)} ${esc(it.unit || 'unidades')} · ${esc(it.category || '')} ${src}</small>
                </div>
                <div class="pi-side">
                    <label class="done-label"><input type="checkbox" data-prod-done ${it.done ? 'checked' : ''}> Hecho</label>
                    <button class="del-btn" type="button" data-prod-del title="Quitar de la producción" aria-label="Quitar">✕</button>
                </div>
            </div>`;
        }).join('');
        box.className = '';
        box.innerHTML = h;
    }

    async function saveProduction() {
        const d = prodDatos();
        if (prodVacia(d) && !(state.prod.tachos > 0)) {
            toast('Cargá la producción antes de guardar.', 'err');
            return;
        }
        const date = $('prodDate').value || state.prodDate || todayISO();
        const btn = $('btnSaveProduction');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            const notes = buildProdNotes();
            const { data: day, error: upErr } = await db.from('production_days')
                .upsert({ production_date: date, notes, created_by: state.user.id }, { onConflict: 'production_date' })
                .select('id,production_date,notes,created_by,created_at')
                .single();
            if (upErr) throw upErr;
            const doneKeys = new Set((state.prodItems || [])
                .filter(it => it.source === 'calculadora' && it.done === true)
                .map(it => [it.product_name, it.flavor || '', Number(it.quantity), it.unit || 'unidades'].join('|')));
            const { error: delErr } = await db.from('production_items')
                .delete().eq('production_day_id', day.id).eq('source', 'calculadora');
            if (delErr) throw delErr;
            const items = calcItemsFromState();
            if (items.length) {
                const rows = items.map(it => Object.assign({ production_day_id: day.id, done: false }, it, {
                    done: doneKeys.has([it.product_name, it.flavor || '', Number(it.quantity), it.unit || 'unidades'].join('|'))
                }));
                const { error: insErr } = await db.from('production_items').insert(rows);
                if (insErr) throw insErr;
            }
            await loadProductionDay(date);
            toast('Producción guardada ✅', 'ok');
        } catch (e) {
            console.error(e);
            toast('No se pudo guardar la producción: ' + errText(e), 'err', 5500);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function ensureProdDay() {
        if (state.prodDay) return state.prodDay;
        const date = $('prodDate').value || state.prodDate || todayISO();
        const { data, error } = await db.from('production_days')
            .upsert({ production_date: date, notes: buildProdNotes(), created_by: state.user.id }, { onConflict: 'production_date' })
            .select('id,production_date,notes,created_by,created_at')
            .single();
        if (error) throw error;
        state.prodDay = data;
        return data;
    }

    const EXTRA_UNITS = [['unidades', 'Unidades'], ['kg', 'Kg'], ['litros', 'Litros'], ['bolsas', 'Bolsas'], ['bandejas', 'Bandejas']];

    function renderExtraFlavorChips() {
        const box = $('extraFlavor');
        const field = $('extraFlavorField');
        if (!box || !field) return;
        const p = productById($('extraProduct').value);
        const flavs = activeFlavors();
        if (!p || !p.has_flavors || !flavs.length) {
            field.classList.add('hidden');
            box.innerHTML = '';
            state.extraFlavor = '';
            return;
        }
        if (!flavs.some(f => f.name === state.extraFlavor)) {
            state.extraFlavor = flavs.some(f => f.name === 'Natural') ? 'Natural' : flavs[0].name;
        }
        field.classList.remove('hidden');
        box.innerHTML = flavs.map(f =>
            `<button type="button" class="pick-chip ${f.name === state.extraFlavor ? 'active' : ''}" data-extra-flavor="${esc(f.name)}">${esc(f.name)}</button>`
        ).join('');
    }

    function renderExtraUnitChips() {
        const box = $('extraUnit');
        if (!box) return;
        if (!EXTRA_UNITS.some(u => u[0] === state.extraUnit)) state.extraUnit = 'unidades';
        box.innerHTML = EXTRA_UNITS.map(([value, label]) =>
            `<button type="button" class="pick-chip ${value === state.extraUnit ? 'active' : ''}" data-extra-unit="${value}">${label}</button>`
        ).join('');
    }

    function populateExtraProductSelect() {
        const sel = $('extraProduct');
        if (!sel) return;
        const current = sel.value;
        const prods = state.products.filter(p => p.active);
        sel.innerHTML = `<option value="">Elegí un producto…</option>` +
            prods.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${isKiloProduct(p) ? ' (kg)' : ''}</option>`).join('');
        if (current && prods.some(p => p.id === current)) sel.value = current;
        renderExtraFlavorChips();
        renderExtraUnitChips();
    }

    function handleExtraProductChange() {
        const p = productById($('extraProduct').value);
        if (p) {
            const map = { kg: 'kg', litro: 'litros', bolsa: 'bolsas', bandeja: 'bandejas', unidad: 'unidades' };
            state.extraUnit = map[String(p.unit || 'unidad').toLowerCase()] || 'unidades';
        }
        renderExtraFlavorChips();
        renderExtraUnitChips();
    }

    function openExtraSheet() {
        populateExtraProductSelect();
        openSheet('extraSheet');
    }

    function stepExtraQty(delta) {
        const inp = $('extraQty');
        if (!inp) return;
        const cur = Number(String(inp.value).replace(',', '.'));
        const base = isFinite(cur) && cur > 0 ? cur : 0;
        const next = Math.round((base + delta) * 100) / 100;
        inp.value = next < 0.01 ? 0.01 : next;
    }

    async function addExtraProduction() {
        const p = productById($('extraProduct').value);
        if (!p) { toast('Elegí un producto.', 'err'); return; }
        const qty = Number(String($('extraQty').value).replace(',', '.'));
        if (!isFinite(qty) || qty <= 0) { toast('Ingresá una cantidad válida.', 'err'); return; }
        let flavor = null;
        if (p.has_flavors) {
            flavor = state.extraFlavor || '';
            if (!flavor) { toast('Elegí un sabor.', 'err'); return; }
        }
        const unit = state.extraUnit || 'unidades';
        const btn = $('btnAddExtra');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Agregando…';
        try {
            const day = await ensureProdDay();
            const { error } = await db.from('production_items').insert({
                production_day_id: day.id,
                product_id: p.id,
                product_name: p.name,
                category: p.category,
                flavor,
                quantity: qty,
                unit,
                done: false,
                source: 'manual'
            });
            if (error) throw error;
            await refreshProdItemsOnly();
            $('extraQty').value = '1';
            updateProdDateLabel();
            closeSheets();
            toast('Elaboración agregada ✅', 'ok');
        } catch (e) {
            console.error(e);
            toast('No se pudo agregar: ' + errText(e), 'err', 5500);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function toggleProdDone(id, done) {
        const { error } = await db.from('production_items').update({ done }).eq('id', id);
        if (error) throw error;
        const it = state.prodItems.find(x => x.id === id);
        if (it) it.done = done;
        renderProdLoaded();
    }

    async function deleteProdItem(id) {
        const it = state.prodItems.find(x => x.id === id);
        if (!it) return;
        if (!confirm(`¿Quitar "${it.product_name}${it.flavor ? ' · ' + it.flavor : ''}" de la producción?`)) return;
        const { error } = await db.from('production_items').delete().eq('id', id);
        if (error) throw error;
        if (it.source === 'calculadora') {
            await loadProductionDay(state.prodDate);
        } else {
            await refreshProdItemsOnly();
        }
        toast('Elaboración quitada', 'ok');
    }

    function clearProductionInputs() {
        if (!confirm('¿Limpiar toda la producción?')) return;
        state.prod.tachos = 0;
        state.prod.sabores = SABORES.map(() => 0);
        state.prod.medianos = SABORES.map(() => 0);
        state.prod.grandes = SABORES_GRANDES.map(() => 0);
        state.prod.barras = SABORES_BARRAS.map(() => 0);
        $('prodNotes').value = '';
        renderProdControls();
        prodCalc();
    }

    async function printProduction() {
        const d = prodDatos();
        const manual = (state.prodItems || []).filter(it => it.source !== 'calculadora' && it.done !== true);
        if (prodVacia(d) && !(state.prod.tachos > 0) && !manual.length) {
            toast('Cargá la producción antes de imprimir.', 'err');
            return;
        }
        const date = $('prodDate').value || state.prodDate || todayISO();
        const rows = [];
        rows.push({ nombre: 'Tachos', cantidad: state.prod.tachos, categoria: 'TACHOS', num: true });
        rows.push({ nombre: 'Chicos salen', cantidad: d.disp, categoria: 'TACHOS', num: true });
        SABORES.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.sabores[i], categoria: 'QUESOS CHICOS', num: true }));
        rows.push({ nombre: 'Total chicos', cantidad: d.chicos, categoria: 'QUESOS CHICOS', num: true });
        SABORES.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.medianos[i], categoria: 'QUESOS MEDIANOS', num: true }));
        rows.push({ nombre: 'Total medianos', cantidad: d.nM, categoria: 'QUESOS MEDIANOS', num: true });
        SABORES_GRANDES.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.grandes[i], categoria: 'QUESOS GRANDES', num: true }));
        rows.push({ nombre: 'Total grandes', cantidad: d.nG, categoria: 'QUESOS GRANDES', num: true });
        SABORES_BARRAS.forEach((s, i) => rows.push({ nombre: s, cantidad: state.prod.barras[i], categoria: 'BARRAS', num: true }));
        rows.push({ nombre: 'Total barras', cantidad: d.nB, categoria: 'BARRAS', num: true });

        // Manuales agrupados por categoría, al final.
        const manualGroups = new Map();
        manual.forEach(it => {
            const cat = String(it.category || CATEGORY_FALLBACK).toUpperCase();
            if (!manualGroups.has(cat)) manualGroups.set(cat, []);
            manualGroups.get(cat).push({ nombre: it.product_name + (it.flavor ? ' · ' + it.flavor : ''), cantidad: `${fmtQty(it.quantity)} ${it.unit || 'unidades'}`, categoria: cat, num: false });
        });

        const filtered = rows.filter(r => Number(r.cantidad) > 0);
        let h = `<div class="grande"><div style="text-align:center"><h2>LA FÁBRICA</h2><p>PRODUCCIÓN DEL DÍA</p><p>${esc(dateFmt(date))}</p></div>`;
        let last = '';
        const rowHtml = r => {
            if (last !== r.categoria) {
                if (last) h += `</table>`;
                h += `<div class="categoria-ticket">${esc(r.categoria)}</div><table>`;
                last = r.categoria;
            }
            h += `<tr><td>${esc(r.nombre)}</td><td>${r.num ? fmtQty(r.cantidad) : esc(r.cantidad)}</td></tr>`;
        };
        filtered.forEach(rowHtml);
        manualGroups.forEach((list, cat) => list.forEach(rowHtml));
        if (last) h += `</table>`;
        const userNotes = $('prodNotes').value.trim();
        h += `<div style="text-align:center;margin-top:12px">`;
        if (state.prod.tachos > 0 || !prodVacia(d)) {
            h += `<p>${d.resta >= 0 ? 'SOBRAN' : 'FALTAN'}: ${fmtQty(Math.abs(d.resta))} chicos</p>`;
        }
        if (userNotes) h += `<p><strong>NOTA:</strong><br>${esc(userNotes).replace(/\n/g, '<br>')}</p>`;
        h += `</div></div>`;
        try {
            const { error } = await db.rpc('lf_save_production_print', { p_date: date, p_ticket: h });
            if (error) throw error;
            printHTML(h);
        } catch (e) {
            toast('No se pudo guardar el historial de impresión: ' + errText(e), 'err', 6000);
        }
    }

    async function loadProductionPrintHistory() {
        const section = $('view-historial');
        if (!section) return;
        let box = $('productionPrintHistory');
        if (!box) {
            box = document.createElement('div');
            box.id = 'productionPrintHistory';
            box.className = 'card';
            section.appendChild(box);
        }
        box.textContent = 'Cargando historial de producción…';
        const { data, error } = await db.from('production_print_history')
            .select('id,production_date,printed_at,snapshot')
            .order('printed_at', { ascending: false }).limit(100);
        if (error) {
            box.textContent = 'Historial de producción no disponible. Revisá la migración 10.';
            return;
        }
        box.innerHTML = '<h2>Historial de producción impresa</h2>';
        if (!data.length) { box.append('Todavía no hay impresiones guardadas.'); return; }
        data.forEach(row => {
            const details = document.createElement('details');
            const heading = document.createElement('summary');
            heading.textContent = dateFmt(row.production_date) + ' · ' +
                new Date(row.printed_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
            details.appendChild(heading);
            const body = document.createElement('div');
            const doc = new DOMParser().parseFromString(row.snapshot.ticket || '', 'text/html');
            doc.querySelectorAll('script,style').forEach(el => el.remove());
            doc.querySelectorAll('br').forEach(el => el.replaceWith('\\n'));
            doc.querySelectorAll('h2,p,tr,div').forEach(el => el.append('\\n'));
            body.style.whiteSpace = 'pre-wrap';
            body.textContent = doc.body.textContent.trim();
            details.appendChild(body);
            box.appendChild(details);
        });
    }

    async function handleCompareProduction() {
        const date = $('prodDate').value || state.prodDate || todayISO();
        openSheet('compareSheet');
        $('compareBody').innerHTML = '<div class="empty-inline">Comparando…</div>';
        try {
            const { data, error } = await db.rpc('lf_production_vs_orders', { p_date: date });
            if (error) throw error;
            const rows = data || [];
            if (!rows.length) {
                $('compareBody').innerHTML = `<div class="empty-inline">No hay pedidos pendientes ni producción cargada para el ${esc(dateFmt(date))}.</div>`;
                return;
            }
            const sorted = rows.slice().sort((a, b) =>
                ((Number(categorySortIndex(a.category)) - Number(categorySortIndex(b.category))) ||
                    byName(a.product_name, b.product_name) || byName(a.flavor || '', b.flavor || '')));
            let h = `<p class="hint" style="margin-bottom:10px">Pedidos <b>pendientes, confirmados o en preparación</b> con entrega hasta el ${esc(dateFmt(date))} comparados con lo producido ese día. Diferencia = producción − pedidos.</p>`;
            h += `<div class="table-wrap"><table class="data-table"><thead><tr><th>Producto</th><th>Sabor</th><th class="num">Pedidos</th><th class="num">A producir</th><th class="num">Diferencia</th></tr></thead><tbody>`;
            sorted.forEach(r => {
                const pedido = Number(r.pedido) || 0;
                const producido = Number(r.a_producir) || 0;
                const dif = Number(r.diferencia) || 0;
                const cls = dif < 0 ? 'diff-neg' : dif > 0 ? 'diff-pos' : 'diff-zero';
                const sign = dif > 0 ? '+' : '';
                h += `<tr>
                    <td><b>${esc(r.product_name || '')}</b><div class="cat">${esc(r.category || '')}</div></td>
                    <td>${esc(r.flavor || '—')}</td>
                    <td class="num">${fmtQty(pedido)}</td>
                    <td class="num">${fmtQty(producido)}</td>
                    <td class="num ${cls}">${sign}${fmtQty(dif)}</td>
                </tr>`;
            });
            h += `</tbody></table></div>
                <p class="hint" style="margin-top:10px"><span class="diff-pos">Verde</span>: se produce de más o no hay pedido pendiente · <span class="diff-neg">Rojo</span>: falta producción para los pedidos · <span class="diff-zero">Gris</span>: coincide.</p>`;
            $('compareBody').innerHTML = h;
        } catch (e) {
            console.error(e);
            $('compareBody').innerHTML = `<div class="empty-inline" style="color:#ffb3b5">No se pudo comparar: ${esc(errText(e))}</div>`;
        }
    }


    /* ==================== LECHE (LITROS BUSCADOS) ==================== */
    function populateMilkDairies() {
        const sel = $('milkDairy');
        if (!sel) return;
        const cur = sel.value;
        sel.innerHTML = `<option value="">Seleccionar tambo…</option>` +
            state.milkDairies.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('');
        if (cur && state.milkDairies.some(d => d.id === cur)) sel.value = cur;
    }

    function dairyNameFromEntry(x) {
        if (!x || !x.dairies) return 'Tambo';
        if (Array.isArray(x.dairies)) return (x.dairies[0] && x.dairies[0].name) || 'Tambo';
        return x.dairies.name || 'Tambo';
    }

    async function initMilkView() {
        await loadDairies();
        populateMilkDairies();
        if (!$('milkDate').value) $('milkDate').value = todayISO();
        if (!$('milkFilterDate').value) $('milkFilterDate').value = todayISO();
        await loadMilkEntries($('milkFilterDate').value || todayISO());
    }

    async function loadMilkEntries(date) {
        const { data, error } = await db.from('milk_collection_entries')
            .select('id,collection_date,liters,notes,receipt_path,recorded_at,dairies(name)')
            .eq('collection_date', date)
            .order('recorded_at', { ascending: false });
        if (error) throw error;
        state.milkEntries = data || [];
        renderMilkEntries();
    }

    function renderMilkEntries() {
        const entries = state.milkEntries || [];
        const total = entries.reduce((s, x) => s + (Number(x.liters) || 0), 0);
        $('milkTotal').textContent = fmtQty(total);

        // Totales por tambo.
        const grouped = new Map();
        entries.forEach(x => {
            const n = dairyNameFromEntry(x);
            grouped.set(n, (grouped.get(n) || 0) + (Number(x.liters) || 0));
        });
        if (!grouped.size) {
            $('milkByDairy').innerHTML = `<div class="empty-inline">Sin registros para esta fecha.</div>`;
        } else {
            $('milkByDairy').innerHTML = Array.from(grouped.entries())
                .sort((a, b) => byName(a[0], b[0]))
                .map(([name, liters]) => `
                    <div class="mini-item" style="cursor:default">
                        <div class="mi-main"><strong>${esc(name)}</strong></div>
                        <div class="mi-side">${fmtQty(liters)} L</div>
                    </div>`).join('');
        }

        if (!entries.length) {
            $('milkEntries').innerHTML = `<div class="empty-inline">No hay registros de leche para esta fecha.</div>`;
            return;
        }
        $('milkEntries').innerHTML = entries.map(x => `
            <div class="milk-entry" data-milk-id="${esc(x.id)}">
                <div class="me-main">
                    <strong>${esc(dairyNameFromEntry(x))} · ${fmtQty(x.liters)} L</strong>
                    <div class="meta">${esc(dateTimeFmt(x.recorded_at))}${x.notes ? ' · ' + esc(x.notes) : ''}</div>
                </div>
                <div class="me-side">
                    ${x.receipt_path ? `<button class="mini-btn2" type="button" data-open-receipt="${esc(x.receipt_path)}">📎 Ver remito</button>` : ''}
                    ${state.isAdmin ? `<button class="mini-btn2 danger-soft" type="button" data-delete-milk="${esc(x.id)}">Eliminar</button>` : ''}
                </div>
            </div>`).join('');
    }

    async function handleMilkSubmit(e) {
        e.preventDefault();
        const dairy = $('milkDairy').value;
        const liters = Number(String($('milkLiters').value).replace(',', '.'));
        const date = $('milkDate').value;
        const file = $('milkReceipt').files && $('milkReceipt').files[0];
        const notes = $('milkNotes').value.trim();
        if (!dairy) { toast('Elegí un tambo.', 'err'); return; }
        if (!isFinite(liters) || liters <= 0) { toast('Ingresá litros válidos.', 'err'); return; }
        if (!date) { toast('Elegí la fecha del viaje.', 'err'); return; }
        if (file) {
            const okTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
            if (file.size > 10 * 1024 * 1024 || !okTypes.includes(file.type)) {
                toast('El remito debe ser JPG, PNG, WEBP o PDF y pesar hasta 10 MB.', 'err', 5000);
                return;
            }
        }
        const btn = $('btnSaveMilk');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        let path = null;
        try {
            if (file) {
                const ext = (String(file.name).split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
                path = state.user.id + '/' + uuid() + '.' + ext;
                const up = await db.storage.from('milk-remittances').upload(path, file, { contentType: file.type, upsert: false });
                if (up.error) throw up.error;
            }
            const { error } = await db.from('milk_collection_entries').insert({
                dairy_id: dairy,
                collection_date: date,
                liters,
                notes: notes || null,
                receipt_path: path,
                created_by: state.user.id
            });
            if (error) {
                if (path) { try { await db.storage.from('milk-remittances').remove([path]); } catch (_) { } }
                throw error;
            }
            $('milkForm').reset();
            $('milkDate').value = todayISO();
            $('milkFilterDate').value = date;
            populateMilkDairies();
            await loadMilkEntries(date);
            toast('Litros guardados ✅', 'ok');
        } catch (err) {
            console.error(err);
            toast('No se pudo guardar: ' + errText(err), 'err', 5500);
        } finally {
            btn.disabled = false;
            btn.textContent = prev;
        }
    }

    async function handleAddDairy() {
        const input = $('newDairyName');
        const name = input.value.trim();
        if (!name) { toast('Escribí el nombre del tambo.', 'err'); return; }
        if (state.milkDairies.some(d => norm(d.name) === norm(name))) { toast('Ese tambo ya existe.', 'err'); return; }
        const btn = $('btnAddDairy');
        btn.disabled = true;
        try {
            const { data, error } = await db.from('dairies').insert({ name, active: true }).select('id,name,active').single();
            if (error) throw error;
            await loadDairies();
            populateMilkDairies();
            if (data && data.id) $('milkDairy').value = data.id;
            input.value = '';
            toast('Tambo agregado ✅', 'ok');
        } catch (err) {
            console.error(err);
            toast('No se pudo agregar el tambo: ' + errText(err), 'err', 4500);
        } finally {
            btn.disabled = false;
        }
    }

    async function openReceipt(path) {
        try {
            const { data, error } = await db.storage.from('milk-remittances').createSignedUrl(path, 300);
            if (error) throw error;
            if (data && data.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
        } catch (err) {
            console.error(err);
            toast('No se pudo abrir el remito: ' + errText(err), 'err', 4500);
        }
    }

    async function deleteMilkEntry(id) {
        const row = state.milkEntries.find(x => x.id === id);
        if (!row) return;
        if (!confirm('¿Eliminar este registro de litros?')) return;
        const { error } = await db.from('milk_collection_entries').delete().eq('id', id);
        if (error) throw error;
        if (row.receipt_path) {
            try { await db.storage.from('milk-remittances').remove([row.receipt_path]); } catch (e) { console.warn(e); }
        }
        await loadMilkEntries($('milkFilterDate').value || todayISO());
        toast('Registro eliminado', 'ok');
    }

    /* ==================== ADMIN (USUARIOS) ==================== */
    async function loadUsers() {
        const { data, error } = await db.rpc('lf_list_users');
        if (error) throw error;
        renderUsers(data || []);
    }

    function renderUsers(users) {
        if (!users.length) {
            $('usersList').innerHTML = `<div class="empty-inline">No hay usuarios registrados.</div>`;
            return;
        }
        $('usersList').innerHTML = users.map(u => {
            const role = u.role || null;
            let actions = '';
            if (role === 'admin') actions = `<span class="pill">Administrador</span>`;
            else if (role === 'familia') actions = `<button class="mini-btn2 danger-soft" type="button" data-user-act="remove" data-user-id="${esc(u.user_id)}">Quitar acceso</button>`;
            else actions = `<button class="mini-btn2" type="button" data-user-act="grant" data-user-id="${esc(u.user_id)}">Dar acceso Familia</button>`;
            const roleTxt = role === 'admin' ? 'Administrador' : role === 'familia' ? 'Familia (puede usar pedidos, producción, clientes, leche e historial)' : 'Sin acceso';
            return `
            <div class="user-card" data-user-id="${esc(u.user_id)}">
                <div class="uc-main">
                    <strong>${esc(u.email || 'Sin correo')}</strong>
                    <small>${roleTxt}</small>
                </div>
                <div class="card-actions">${actions}</div>
            </div>`;
        }).join('');
    }

    async function setUserRole(userId, role) {
        const { error } = await db.rpc('lf_set_role', { p_user: userId, p_role: role });
        if (error) throw error;
        await loadUsers();
        toast(role === 'familia' ? 'Acceso de Familia otorgado ✅' : 'Acceso quitado', 'ok');
    }

    /* ==================== ADMIN (CORREO DEL RESUMEN DIARIO) ==================== */
    const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    const EMAIL_KIND_LABEL = { resumen: 'Resumen de las 11:00', aviso: 'Aviso de las 12:00' };
    const EMAIL_ORIGIN_LABEL = { cron: 'Automático', manual: 'Envío manual', prueba: 'Prueba' };
    const EMAIL_STATUS = {
        pendiente: { label: 'Enviando…', cls: 'warn' },
        enviado: { label: 'Enviado', cls: 'good' },
        error: { label: 'Error', cls: 'bad' },
        omitido: { label: 'Omitido', cls: 'info' }
    };
    let emailPollTimer = null;

    function setBtnBusy(btn, busy, busyText) {
        if (!btn) return;
        if (busy) {
            if (!btn.dataset.idleLabel) btn.dataset.idleLabel = btn.textContent;
            btn.disabled = true;
            btn.textContent = busyText || 'Procesando…';
        } else {
            btn.disabled = false;
            if (btn.dataset.idleLabel) {
                btn.textContent = btn.dataset.idleLabel;
                delete btn.dataset.idleLabel;
            }
        }
    }

    async function loadEmailAdmin() {
        if (!state.isAdmin) return;
        try {
            const { data, error } = await db.rpc('lf_email_config_get');
            if (error) throw error;
            state.emailConfig = data || {};
            renderEmailConfig();
            await refreshEmailLogs();
        } catch (e) {
            console.error(e);
            const pill = $('emailStatusPill');
            if (pill) { pill.className = 'pill bad'; pill.textContent = 'Error al cargar'; }
            const logs = $('emailLogs');
            if (logs) logs.innerHTML = `<div class="empty-inline">No se pudo cargar el correo: ${esc(errText(e))}</div>`;
        }
    }

    async function refreshEmailLogs() {
        clearTimeout(emailPollTimer);
        const { data, error } = await db.rpc('lf_email_logs', { p_limit: 12 });
        if (error) throw error;
        state.emailLogs = Array.isArray(data) ? data : [];
        renderEmailLogs();
        // Mientras haya envíos en curso, consultar de nuevo en unos segundos.
        if (state.emailLogs.some(l => l.status === 'pendiente')) {
            emailPollTimer = setTimeout(() => {
                if (state.isAdmin && state.activeView === 'admin') {
                    refreshEmailLogs().catch(e => console.error(e));
                }
            }, 3500);
        }
    }

    function renderEmailConfig() {
        const cfg = state.emailConfig || {};
        const pill = $('emailStatusPill');
        if (pill) {
            if (cfg.enabled) { pill.className = 'pill good'; pill.textContent = 'Activo'; }
            else if (cfg.has_api_key && cfg.from_email) { pill.className = 'pill info'; pill.textContent = 'Listo para activar'; }
            else { pill.className = 'pill'; pill.textContent = 'Sin configurar'; }
        }
        const provider = $('emailProvider');
        if (provider) provider.value = cfg.provider === 'resend' ? 'resend' : 'brevo';
        if ($('emailFromName')) $('emailFromName').value = cfg.from_name || 'La Fábrica';
        if ($('emailTo')) $('emailTo').value = cfg.to_email || 'charlisanna131271@gmail.com';
        if ($('emailAlertTo')) $('emailAlertTo').value = cfg.alert_email || 'charlisanna131271@gmail.com';
        if ($('emailFrom')) $('emailFrom').value = cfg.from_email || '';
        if ($('emailEnabled')) $('emailEnabled').checked = !!cfg.enabled;
        const keyInput = $('emailApiKey');
        if (keyInput) {
            keyInput.value = '';
            keyInput.placeholder = cfg.has_api_key
                ? `Guardada (${cfg.api_key_hint || '••••'}) · dejá vacío para conservarla`
                : 'Pegá acá la clave API del proveedor';
        }
        const hint = $('emailKeyHint');
        if (hint) {
            hint.textContent = cfg.has_api_key
                ? 'La clave API está guardada cifrada en Supabase Vault. No se muestra en la app; si la cambiás, pegá la nueva.'
                : 'La clave API se guarda cifrada en Supabase Vault y nunca se muestra en la app.';
        }
        updateEmailProviderHints();
    }

    function updateEmailProviderHints() {
        const p = $('emailProvider') ? $('emailProvider').value : 'brevo';
        const from = $('emailFrom');
        if (from) {
            from.placeholder = p === 'resend' ? 'onboarding@resend.dev' : 'tu@gmail.com';
        }
    }

    async function saveEmailConfig(e) {
        if (e) e.preventDefault();
        const provider = $('emailProvider') ? $('emailProvider').value : 'brevo';
        const to = ($('emailTo').value || '').trim();
        const alert = ($('emailAlertTo').value || '').trim();
        const from = ($('emailFrom').value || '').trim();
        const fromName = ($('emailFromName').value || '').trim() || 'La Fábrica';
        const key = ($('emailApiKey').value || '').trim();
        const enabled = $('emailEnabled').checked;
        const cfg = state.emailConfig || {};
        if (!EMAIL_RE.test(to)) { toast('El correo de papá (destinatario) no es válido.', 'err'); return; }
        if (alert && !EMAIL_RE.test(alert)) { toast('El correo de aviso no es válido.', 'err'); return; }
        if (from && !EMAIL_RE.test(from)) { toast('El correo remitente no es válido.', 'err'); return; }
        if (enabled) {
            if (!from) { toast('Para activar el envío cargá el correo remitente verificado en el proveedor.', 'err'); return; }
            if (!key && !cfg.has_api_key) { toast('Para activar el envío pegá la clave API del proveedor.', 'err'); return; }
        }
        const btn = $('btnSaveEmail');
        setBtnBusy(btn, true, 'Guardando…');
        try {
            const { data, error } = await db.rpc('lf_email_config_set', {
                p_provider: provider,
                p_to_email: to,
                p_alert_email: alert || to,
                p_from_email: from,
                p_from_name: fromName,
                p_enabled: enabled,
                p_api_key: key || null,
                p_reply_to: cfg.reply_to || null
            });
            if (error) throw error;
            state.emailConfig = data || {};
            renderEmailConfig();
            toast(enabled ? 'Correo guardado y activado ✅' : 'Correo guardado (envío automático desactivado)', 'ok');
            await refreshEmailLogs().catch(e => console.error(e));
        } catch (err2) {
            console.error(err2);
            toast('No se pudo guardar el correo: ' + errText(err2), 'err', 5500);
        } finally {
            setBtnBusy(btn, false);
        }
    }

    function emailSendError(res, fallback) {
        const data = res && res.data;
        if (res && res.error) return errText(res.error);
        if (data && data.ok) return null;
        if (data && data.skipped && data.reason === 'deshabilitado') return data.message || 'El envío automático está desactivado.';
        return (data && (data.error || data.message)) || fallback || 'No se pudo enviar el correo.';
    }

    async function sendTestEmailNow() {
        const cfg = state.emailConfig || {};
        if (!cfg.has_api_key) { toast('Primero guardá la clave API del proveedor.', 'err'); return; }
        if (!cfg.from_email) { toast('Primero guardá el correo remitente.', 'err'); return; }
        const btn = $('btnTestEmail');
        setBtnBusy(btn, true, 'Enviando prueba…');
        try {
            const res = await db.rpc('lf_email_send_test', { p_to_email: null });
            const msg = emailSendError(res, 'No se pudo enviar la prueba.');
            if (msg) { toast(msg, 'err', 5500); return; }
            toast(`Prueba enviada a ${res.data.recipient || 'tu correo'}. Puede tardar unos segundos en llegar.`, 'ok', 5000);
            await refreshEmailLogs().catch(e => console.error(e));
        } catch (err) {
            console.error(err);
            toast('No se pudo enviar la prueba: ' + errText(err), 'err', 5500);
        } finally {
            setBtnBusy(btn, false);
        }
    }

    async function sendSummaryEmailNow() {
        const btn = $('btnSendSummaryEmail');
        setBtnBusy(btn, true, 'Enviando resumen…');
        try {
            const res = await db.rpc('lf_email_send_summary_now');
            const msg = emailSendError(res, 'No se pudo enviar el resumen.');
            if (msg) { toast(msg, 'err', 5500); return; }
            toast(`Resumen de hoy enviado a ${res.data.recipient || 'papá'}.`, 'ok', 5000);
            await refreshEmailLogs().catch(e => console.error(e));
        } catch (err) {
            console.error(err);
            toast('No se pudo enviar el resumen: ' + errText(err), 'err', 5500);
        } finally {
            setBtnBusy(btn, false);
        }
    }

    function renderEmailLogs() {
        const box = $('emailLogs');
        if (!box) return;
        const logs = state.emailLogs || [];
        if (!logs.length) {
            box.innerHTML = `<div class="empty-inline">Todavía no hay envíos registrados. Cuando se mande el resumen o un aviso, aparece acá.</div>`;
            return;
        }
        box.innerHTML = logs.map(l => {
            const st = EMAIL_STATUS[l.status] || { label: l.status || '—', cls: '' };
            const kind = EMAIL_KIND_LABEL[l.kind] || l.kind || 'Envío';
            const origin = EMAIL_ORIGIN_LABEL[l.origin] || l.origin || '';
            const when = dateTimeFmt(l.created_at);
            const sent = l.sent_at ? `Enviado ${dateTimeFmt(l.sent_at)}` : '';
            return `
            <div class="email-log">
                <div class="el-main">
                    <div class="el-title">
                        <span>${esc(kind)}</span>
                        <span class="el-date">${esc(dateFmt(l.summary_date))}</span>
                        <span class="pill ${esc(st.cls)}">${esc(st.label)}</span>
                    </div>
                    <small>${esc(l.subject || '')}</small>
                    <small>Para ${esc(l.recipient || '—')}${origin ? ' · ' + esc(origin) : ''}</small>
                    ${l.error ? `<small class="el-note err">${esc(l.error)}</small>` : ''}
                </div>
                <div class="el-side">${esc(when)}${sent ? `<br>${esc(sent)}` : ''}</div>
            </div>`;
        }).join('');
    }


    /* ==================== EVENTOS ==================== */
    function safe(promise) {
        Promise.resolve(promise).catch(e => { console.error(e); toastError(e); });
    }

    async function openPasteWithClipboard() {
        openPasteSheet();
        try {
            const t = await navigator.clipboard.readText();
            if (t && t.trim()) {
                $('pasteText').value = t;
                renderPastePreview();
            }
        } catch (e) {
            $('pasteMsg').textContent = 'No pude leer el portapapeles automáticamente. Pegá el pedido en el cuadro de arriba.';
        }
    }

    function wireEvents() {
        // ---------- Sesión ----------
        $('loginForm').addEventListener('submit', handleLoginSubmit);
        $('btnRetryAccess').addEventListener('click', async () => {
            try {
                const { data } = await db.auth.getSession();
                await handleSession(data && data.session ? data.session : null);
            } catch (e) { toastError(e); }
        });
        $('btnNoAccessLogout').addEventListener('click', logout);
        $('btnLogout').addEventListener('click', () => { if (confirm('¿Cerrar sesión?')) logout(); });

        // ---------- Navegación / modales ----------
        $('mainNav').addEventListener('click', e => {
            const tab = e.target.closest('.tab[data-view]');
            if (tab) switchView(tab.dataset.view);
        });
        document.addEventListener('click', e => { if (e.target.closest('[data-close-sheet]')) closeSheets(); });
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (document.querySelector('.sheet.open')) closeSheets();
            else if ($('cartDrawer').classList.contains('open')) closeCart();
        });

        // ---------- Pedidos (POS) ----------
        $('posSearch').addEventListener('input', e => { state.posSearch = e.target.value; renderPOS(); });
        $('posCategories').addEventListener('click', e => {
            const b = e.target.closest('[data-cat]');
            if (!b) return;
            const cat = b.dataset.cat;
            if (!cat) state.selectedCategories.clear();
            else if (state.selectedCategories.has(cat)) state.selectedCategories.delete(cat);
            else state.selectedCategories.add(cat);
            renderPOS();
        });
        $('posProducts').addEventListener('click', e => {
            const fav = e.target.closest('[data-pos-act="flavors"]');
            if (fav) { openFlavors(fav.dataset.pid); return; }
            handleQtyArea(e, $('posProducts'));
        });
        $('posProducts').addEventListener('change', e => handleQtyArea(e, $('posProducts')));
        $('flavorsBody').addEventListener('click', e => {
            if (e.target.closest('[data-flav-close]')) { closeSheets(); return; }
            handleQtyArea(e, $('flavorsBody'));
        });
        $('flavorsBody').addEventListener('change', e => handleQtyArea(e, $('flavorsBody')));
        $('btnPaste').addEventListener('click', openPasteSheet);
        $('btnPastePrint').addEventListener('click', () => safe(openPasteWithClipboard()));
        $('btnCancelEdit').addEventListener('click', cancelEditOrder);

        // ---------- Carrito ----------
        $('posCartBtn').addEventListener('click', openCart);
        $('btnOpenCart').addEventListener('click', openCart);
        $('btnCloseCart').addEventListener('click', closeCart);
        $('cartBackdrop').addEventListener('click', closeCart);
        $('sheetBackdrop').addEventListener('click', closeSheets);
        $('cartCustomer').addEventListener('input', syncCartCustomerUI);
        $('cartCustomer').addEventListener('change', syncCartCustomerUI);
        $('btnPickCustomer').addEventListener('click', openCustomerPicker);
        $('customerPickerSearch').addEventListener('input', renderCustomerPicker);
        $('customerPickerList').addEventListener('click', e => {
            const b = e.target.closest('[data-pick-customer]');
            if (b) pickCustomer(b.dataset.pickCustomer);
        });
        $('cartList').addEventListener('click', e => {
            const item = e.target.closest('.cart-item');
            const el = e.target.closest('[data-cart-act]');
            if (!item || !el) return;
            const key = item.dataset.key;
            const act = el.dataset.cartAct;
            if (act === 'inc' || act === 'dec') {
                const step = Number(el.dataset.step) || 1;
                incLine(key, act === 'dec' ? -step : step);
            } else if (act === 'remove') {
                removeLine(key);
            }
        });
        $('cartList').addEventListener('change', e => {
            const item = e.target.closest('.cart-item');
            const el = e.target.closest('[data-cart-act]');
            if (!item || !el) return;
            const key = item.dataset.key;
            if (el.dataset.cartAct === 'price') setLinePrice(key, el.value);
            else if (el.dataset.cartAct === 'qty') setLineQty(key, el.value);
        });
        $('btnSaveOrder').addEventListener('click', () => { safe(saveOrder()); });
        $('btnWhatsapp').addEventListener('click', () => safe(handleWhatsappCart()));
        $('btnCopy').addEventListener('click', () => safe(handleCopyCart()));
        $('btnPrint').addEventListener('click', printDefaultCart);
        $('btnEmptyCart').addEventListener('click', () => {
            if (!state.cart.length) { toast('El carrito ya está vacío.'); return; }
            if (!confirm('¿Vaciar todo el carrito?')) return;
            clearCart();
            if (!state.editingOrder) resetCartCustomerFields();
            toast('Carrito vaciado');
        });

        // ---------- Pegar pedido de WhatsApp ----------
        $('pasteText').addEventListener('input', renderPastePreview);
        $('btnPasteFromClipboard').addEventListener('click', () => safe(handlePasteFromClipboard()));
        $('btnPasteClear').addEventListener('click', () => { $('pasteText').value = ''; renderPastePreview(); });
        $('btnPasteToCart').addEventListener('click', () => safe(handlePasteToCart()));
        $('btnPasteSavePrint').addEventListener('click', () => safe(handlePasteSavePrint()));

        // ---------- Pedido guardado (hoja) ----------
        $('savedPrint').addEventListener('click', printSavedOrder);
        $('savedWa').addEventListener('click', handleWhatsappSaved);
        $('savedViewOrders').addEventListener('click', () => { closeSheets(); switchView('guardados'); });
        $('savedClose').addEventListener('click', () => { closeSheets(); switchView('pedidos'); });

        // ---------- Guardados ----------
        $('btnReloadOrders').addEventListener('click', () => safe(loadOrders().then(() => toast('Pedidos actualizados', 'ok'))));
        $('ordersSearch').addEventListener('input', renderOrders);
        $('ordersStatusChips').addEventListener('click', e => {
            const b = e.target.closest('[data-order-status]');
            if (!b) return;
            state.ordersStatus = b.dataset.orderStatus;
            renderOrders();
        });
        $('ordersList').addEventListener('click', e => {
            const btn = e.target.closest('[data-order-act]');
            if (!btn) return;
            const card = btn.closest('[data-order-id]');
            if (!card) return;
            const order = state.orders.find(o => o.id === card.dataset.orderId);
            handleOrderAction(btn.dataset.orderAct, order);
        });
        $('ordersList').addEventListener('change', e => {
            const sel = e.target.closest('[data-order-status-select]');
            if (!sel) return;
            safe(changeOrderStatus(sel.dataset.orderStatusSelect, sel.value, sel));
        });

        // ---------- Clientes ----------
        $('btnNewCustomer').addEventListener('click', () => openCustomerSheet(null));
        $('customersSearch').addEventListener('input', renderCustomers);
        $('customersFilterChips').addEventListener('click', e => {
            const b = e.target.closest('[data-customer-filter]');
            if (!b) return;
            state.customersFilter = b.dataset.customerFilter;
            renderCustomers();
        });
        $('customersList').addEventListener('click', e => {
            const btn = e.target.closest('[data-customer-act]');
            if (!btn) return;
            const card = btn.closest('[data-customer-id]');
            if (!card) return;
            const c = state.customers.find(x => x.id === card.dataset.customerId);
            if (!c) return;
            const act = btn.dataset.customerAct;
            if (act === 'edit') openCustomerSheet(c);
            else if (act === 'toggle') safe(toggleCustomer(c));
            else if (act === 'delete') safe(deleteCustomer(c));
        });
        $('customerForm').addEventListener('submit', handleCustomerSubmit);

        // ---------- Historial ----------
        $('btnRunHistory').addEventListener('click', () => safe(runHistorySearch()));
        $('btnRunSales').addEventListener('click', () => safe(runSalesReport()));

        // ---------- Catálogo ----------
        $('btnNewProduct').addEventListener('click', () => openProductSheet(null));
        $('catalogSearch').addEventListener('input', renderCatalog);
        $('catalogFilter').addEventListener('change', e => { state.catalogFilter = e.target.value; renderCatalog(); });
        $('catalogList').addEventListener('click', e => {
            const b = e.target.closest('[data-product-act]');
            if (!b) return;
            const act = b.dataset.productAct;
            const pid = b.dataset.pid;
            if (act === 'edit') {
                const p = productById(pid);
                if (p) openProductSheet(p);
            } else if (act === 'toggle') safe(toggleProduct(pid));
        });
        $('catalogCategories').addEventListener('click', e => {
            const t = e.target.closest('[data-category-toggle]');
            if (t) { safe(toggleCategory(t.dataset.categoryToggle)); return; }
            const d = e.target.closest('[data-category-delete]');
            if (d) safe(deleteCategory(d.dataset.categoryDelete));
        });
        $('catalogFlavors').addEventListener('click', e => {
            const t = e.target.closest('[data-flavor-toggle]');
            if (t) { safe(toggleFlavor(t.dataset.flavorToggle)); return; }
            const d = e.target.closest('[data-flavor-delete]');
            if (d) safe(deleteFlavor(d.dataset.flavorDelete));
        });
        $('btnAddCategory').addEventListener('click', () => safe(addCategory()));
        $('btnAddFlavor').addEventListener('click', () => safe(addFlavor()));
        $('newCategoryName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(addCategory()); } });
        $('newFlavorName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(addFlavor()); } });
        $('productForm').addEventListener('submit', handleProductSubmit);

        // ---------- Producción ----------
        $('prodDate').addEventListener('change', e => {
            const d = e.target.value;
            if (!d) return;
            state.prodDate = d;
            safe(loadProductionDay(d));
        });
        $('btnSaveProduction').addEventListener('click', () => safe(saveProduction()));
        $('btnPrintProduction').addEventListener('click', () => safe(printProduction()));
        $('btnClearProduction').addEventListener('click', clearProductionInputs);
        $('btnCompareProduction').addEventListener('click', () => safe(handleCompareProduction()));
        $('btnOpenExtra').addEventListener('click', openExtraSheet);
        $('btnAddExtra').addEventListener('click', () => safe(addExtraProduction()));
        $('extraProduct').addEventListener('change', handleExtraProductChange);
        $('extraFlavor').addEventListener('click', e => {
            const b = e.target.closest('[data-extra-flavor]');
            if (!b) return;
            state.extraFlavor = b.dataset.extraFlavor;
            renderExtraFlavorChips();
        });
        $('extraUnit').addEventListener('click', e => {
            const b = e.target.closest('[data-extra-unit]');
            if (!b) return;
            state.extraUnit = b.dataset.extraUnit;
            renderExtraUnitChips();
        });
        $('extraQtyMinus').addEventListener('click', () => stepExtraQty(-1));
        $('extraQtyPlus').addEventListener('click', () => stepExtraQty(1));
        $('prodLoadedList').addEventListener('change', e => {
            const cb = e.target.closest('[data-prod-done]');
            if (!cb) return;
            const row = cb.closest('[data-prod-item-id]');
            if (!row) return;
            safe(toggleProdDone(row.dataset.prodItemId, cb.checked).catch(err => { cb.checked = !cb.checked; throw err; }));
        });
        $('prodLoadedList').addEventListener('click', e => {
            const b = e.target.closest('[data-prod-del]');
            if (!b) return;
            const row = b.closest('[data-prod-item-id]');
            if (row) safe(deleteProdItem(row.dataset.prodItemId));
        });

        // ---------- Leche ----------
        $('milkForm').addEventListener('submit', handleMilkSubmit);
        $('btnAddDairy').addEventListener('click', () => safe(handleAddDairy()));
        $('newDairyName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(handleAddDairy()); } });
        $('milkFilterDate').addEventListener('change', e => { const d = e.target.value; if (d) safe(loadMilkEntries(d)); });
        $('btnRefreshMilk').addEventListener('click', () => safe(loadMilkEntries($('milkFilterDate').value || todayISO()).then(() => toast('Registros actualizados', 'ok'))));
        $('milkEntries').addEventListener('click', e => {
            const view = e.target.closest('[data-open-receipt]');
            if (view) { safe(openReceipt(view.dataset.openReceipt)); return; }
            const del = e.target.closest('[data-delete-milk]');
            if (del) safe(deleteMilkEntry(del.dataset.deleteMilk));
        });

        // ---------- Admin ----------
        $('btnReloadUsers').addEventListener('click', () => safe(Promise.all([loadUsers(), loadEmailAdmin()]).then(() => toast('Datos actualizados', 'ok'))));
        $('usersList').addEventListener('click', e => {
            const b = e.target.closest('[data-user-act]');
            if (!b) return;
            const userId = b.dataset.userId;
            const act = b.dataset.userAct;
            b.disabled = true;
            safe(setUserRole(userId, act === 'grant' ? 'familia' : null).catch(err => { b.disabled = false; throw err; }));
        });

        // ---------- Admin: correo del resumen diario ----------
        $('emailConfigForm').addEventListener('submit', e => safe(saveEmailConfig(e)));
        $('emailProvider').addEventListener('change', updateEmailProviderHints);
        $('btnTestEmail').addEventListener('click', () => safe(sendTestEmailNow()));
        $('btnSendSummaryEmail').addEventListener('click', () => safe(sendSummaryEmailNow()));
        $('btnReloadEmailLogs').addEventListener('click', () => safe(refreshEmailLogs().then(() => toast('Envíos actualizados', 'ok'))));
    }

    /* ==================== INICIO ==================== */
    function init() {
        try { wireEvents(); } catch (e) { console.error('Error enlazando eventos:', e); }
        initAuth();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

})();
