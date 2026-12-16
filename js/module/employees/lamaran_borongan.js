// ===================================================
// lamaran_borongan.js
// Halaman ERP "Data Lamaran Kerja Borongan"
// Semua data lewat FUNGSI DATABASE (schema hrd):
//   lamaran_list, lamaran_filter_options, panggil_lamaran
// WAJIB: jalankan lamaran_borongan.sql di Supabase terlebih dulu.
// ===================================================

// ===================================================
// KELOMPOK 1: PENGATURAN (KONFIGURASI)
// Fungsi: nilai tetap yang dipakai di seluruh file.
// ===================================================
const supabaseClient = window.supabaseClient;

const RPC_LIST = "lamaran_list";
const RPC_TOLAK = "tolak_lamaran";
const RPC_PANGGIL = "panggil_lamaran";
const ROWS_PER_PAGE = 50;
const LOGIN_PAGE = "../../login.html";   // PERLU DICEK: path login dari halaman ini

const JK_OPTS = [{ value: "Laki-laki", label: "Laki-laki" }, { value: "Perempuan", label: "Perempuan" }];
const PEND_OPTS = ["SD", "SMP", "SMA", "D3", "S1"].map(v => ({ value: v, label: v }));
const RIWAYAT_OPTS = [{ value: "true", label: "Pernah Bekerja" }, { value: "false", label: "Baru" }];
const PUNGLI_OPTS = [{ value: "true", label: "Ya" }, { value: "false", label: "Tidak" }];
// Sumber informasi: value = teks asli di database, label = teks singkat untuk tampilan
const INFO_KERABAT = "Kerabat (saudara, teman atau kenalan)";
const INFO_EXDMB = "Saya pernah bekerja di DMB, dan sudah punya link dari sebelumnya";
const INFO_OPTS = [
    { value: "Kepala Desa Kalijaya", label: "Kepala Desa Kalijaya" },
    { value: "Ormas", label: "Ormas" },
    { value: "Media Sosial", label: "Media Sosial" },
    { value: INFO_KERABAT, label: "Kerabat" },
    { value: INFO_EXDMB, label: "Ex-DMB" }
];
// Menyingkat nilai info_loker untuk tampilan (Kerabat (saudara, ...) -> Kerabat; "Saya pernah bekerja di DMB..." -> Ex-DMB)
const infoShort = (v) => v === INFO_KERABAT ? "Kerabat" : v === INFO_EXDMB ? "Ex-DMB" : String(v ?? "");

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

// ===================================================
// KELOMPOK 2: STATE (DATA SEMENTARA DI MEMORI)
// Fungsi: search, filter, halaman, dan data dipisah per tab, jadi pindah
// tab tidak menghilangkan pengaturan tab lainnya.
// ===================================================
function newTabState() {
    return {
        search: "",
        filters: { jk: [], pendidikan: [], riwayat: [], pungli: [], info: [], referensi: "", dari: "", sampai: "" },
        page: 1, total: 0, rows: [], loaded: false
    };
}
const state = {
    tab: "waiting",
    waiting: newTabState(),
    history: newTabState(),
    selected: new Set(),    // id baris yang dicentang (khusus Waiting List, tetap tersimpan antar halaman)
    reqId: 0,
    calling: false
};

// ===================================================
// KELOMPOK 3: FUNGSI BANTU (HELPER)
// ===================================================
const $ = (id) => document.getElementById(id);
const rpc = (name, args) => supabaseClient.schema("hrd").rpc(name, args);

function esc(v) {
    return String(v ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
// Tampilan nama: huruf depan tiap kata kapital (hanya tampilan, data asli tidak diubah)
const titleCase = (s) => String(s ?? "").toLowerCase().replace(/(^|[\s.'\-(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const digits = (s) => String(s || "").replace(/\D/g, "");
const fmtKtp = (s) => { const d = digits(s); return [d.slice(0, 6), d.slice(6, 12), d.slice(12, 16)].filter(Boolean).join(" "); };
const fmtTelp = (s) => { const d = digits(s); return [d.slice(0, 4), d.slice(4, 8), d.slice(8)].filter(Boolean).join(" "); };
function fmtTgl(iso) {
    if (!iso) return "-";
    const p = String(iso).slice(0, 10).split("-");
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : "-";
}
// Tanggal lamaran dari created_at (timestamp) -> "dd mmm yy", zona waktu WIB. Contoh: 16 Des 26
const BLN_SINGKAT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
function fmtTglLamaran(ts) {
    if (!ts) return "-";
    const d = new Date(ts);
    if (isNaN(d)) return "-";
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric" })
        .formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
    return `${p.day} ${BLN_SINGKAT[parseInt(p.month, 10) - 1]} ${p.year.slice(-2)}`;
}
function periodeLabel(v) {   // "2026-10" -> "Oktober 2026"
    const [y, m] = String(v).split("-");
    return `${BULAN[(parseInt(m, 10) || 1) - 1]} ${y}`;
}
function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function showToast(text) {
    const t = $("lbToast");
    t.textContent = text;
    t.style.display = "block";
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { t.style.display = "none"; }, 2500);
}
const cur = () => state[state.tab];
const isWaiting = () => state.tab === "waiting";

// ===================================================
// KELOMPOK 4: INISIALISASI
// Fungsi: memastikan sudah login, memasang semua tombol, lalu memuat tab awal.
// ===================================================
document.addEventListener("DOMContentLoaded", async () => {
    try {
        const { data } = await supabaseClient.auth.getSession();
        if (!data || !data.session) { window.location.replace(LOGIN_PAGE); return; }
    } catch (err) {
        console.error("Gagal cek sesi:", err);
    }

    setupTabs();
    setupSearch();
    setupFilter();
    setupTable();
    setupPanggil();
    await switchTab("waiting", true);
});

// ===================================================
// KELOMPOK 5: TAB
// Fungsi: pindah Waiting List / History. Kolom pencarian dan filter
// ditampilkan sesuai pengaturan tab yang dibuka.
// ===================================================
function setupTabs() {
    document.querySelectorAll(".lb-tab").forEach(btn => {
        btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
}

async function switchTab(tab, force) {
    if (!force && tab === state.tab) return;
    state.tab = tab;
    document.querySelectorAll(".lb-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
    $("inputSearch").value = cur().search;
    $("filterPanel").hidden = true;
    updateFilterBadge();
    updatePanggilButton();
    renderTableHead();
    if (!cur().loaded) {
        await loadPage();
    } else {
        renderBody();
        renderPagination();
    }
}

// ===================================================
// KELOMPOK 6: SEARCH
// Fungsi: mencari nama saja (dikerjakan di database).
// ===================================================
function setupSearch() {
    let timer = null;
    $("inputSearch").addEventListener("input", (e) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            cur().search = e.target.value.trim();
            cur().page = 1;
            loadPage();
        }, 400);
    });
}

// ===================================================
// KELOMPOK 7: FILTER
// Fungsi: panel filter berisi Jenis Kelamin, Pendidikan, Periode
// (rentang tanggal lamaran / pemanggilan, sesuai tab), Riwayat, Potensi Pungli, dan Referensi
// (kolom ketik; database mencari teks yang mengandung ATAU mirip, jadi salah
// ketik ringan seperti "abul" tetap menemukan "Abdul").
// Filter baru berlaku setelah tombol "Terapkan".
// ===================================================
// Kalender rentang tanggal (flatpickr) dibuat ulang setiap panel filter dibuka
let fpTanggal = null;
let tglPending = { dari: "", sampai: "" };

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function updateTglInfo() {
    const a = tglPending.dari, b = tglPending.sampai;
    $("tglInfo").textContent = !a ? "Belum ada tanggal dipilih." : (a === b ? `Dipilih: ${fmtTgl(a)}` : `Dipilih: ${fmtTgl(a)} s/d ${fmtTgl(b)}`);
}

function filterGroupDefs() {
    return [
        { key: "jk", label: "Jenis Kelamin", opts: JK_OPTS },
        { key: "pendidikan", label: "Pendidikan", opts: PEND_OPTS },
        { key: "riwayat", label: "Riwayat", opts: RIWAYAT_OPTS },
        { key: "pungli", label: "Potensi Pungli", opts: PUNGLI_OPTS },
        { key: "info", label: "Informasi", opts: INFO_OPTS }
    ];
}

function renderFilterGroups() {
    if (fpTanggal) { fpTanggal.destroy(); fpTanggal = null; }
    const f = cur().filters;
    const html = {};
    filterGroupDefs().forEach(g => {
        const items = g.opts.map(o => `
            <label class="lb-fg-item"><input type="checkbox" data-key="${g.key}" value="${esc(o.value)}" ${f[g.key].includes(o.value) ? "checked" : ""}><span>${esc(o.label)}</span></label>`).join("");
        html[g.key] = `
            <div class="lb-fg">
                <button type="button" class="lb-fg-head" data-fg="${g.key}"><span>${esc(g.label)}</span><i class="fa-solid fa-chevron-down"></i></button>
                <div class="lb-fg-body" id="fgb_${g.key}">${items}</div>
            </div>`;
    });

    const tglGroup = `
        <div class="lb-fg">
            <button type="button" class="lb-fg-head" data-fg="tanggal"><span>Tanggal</span><i class="fa-solid fa-chevron-down"></i></button>
            <div class="lb-fg-body lb-fg-cal" id="fgb_tanggal">
                <input type="text" class="lb-cal-input" id="fltTgl">
                <div class="lb-fg-hint" id="tglInfo"></div>
                <div class="lb-fg-hint">Berdasarkan tanggal ${isWaiting() ? "lamaran" : "pemanggilan"}. Klik tanggal awal, lalu tanggal akhir. Satu klik saja = satu hari.</div>
                <button type="button" class="lb-link" id="btnTglClear">Hapus tanggal</button>
            </div>
        </div>`;

    const refGroup = `
        <div class="lb-fg">
            <button type="button" class="lb-fg-head" data-fg="referensi"><span>Referensi</span><i class="fa-solid fa-chevron-down"></i></button>
            <div class="lb-fg-body" id="fgb_referensi">
                <input type="text" class="lb-fg-input" id="fltReferensi" placeholder="Ketik nama referensi..." value="${esc(f.referensi)}" autocomplete="off">
                <div class="lb-fg-hint">Toleran salah ketik. Contoh: "abul" tetap menemukan "Abdul".</div>
            </div>
        </div>`;

    $("filterGroups").innerHTML = html.jk + html.pendidikan + tglGroup + html.riwayat + html.pungli + html.info + refGroup;

    tglPending = { dari: f.dari, sampai: f.sampai };
    if (window.flatpickr) {
        const loc = (flatpickr.l10ns && flatpickr.l10ns.id) ? "id" : "default";
        fpTanggal = flatpickr($("fltTgl"), {
            mode: "range", inline: true, dateFormat: "Y-m-d", locale: loc,
            defaultDate: [f.dari, f.sampai].filter(Boolean),
            onChange(sel) {
                if (sel.length === 0) tglPending = { dari: "", sampai: "" };
                else if (sel.length === 1) tglPending = { dari: ymd(sel[0]), sampai: ymd(sel[0]) };
                else tglPending = { dari: ymd(sel[0]), sampai: ymd(sel[1]) };
                updateTglInfo();
            }
        });
        $("btnTglClear").addEventListener("click", () => { fpTanggal.clear(); });
    } else {
        $("tglInfo").textContent = "Kalender gagal dimuat. Periksa koneksi internet.";
    }
    updateTglInfo();
}

function setupFilter() {
    $("btnFilter").addEventListener("click", (e) => {
        e.stopPropagation();
        const open = $("filterPanel").hidden;
        if (open) renderFilterGroups();     // selalu tampilkan nilai filter tab aktif
        $("filterPanel").hidden = !open;
    });
    // composedPath dipakai karena kalender menggambar ulang isinya saat diklik
    document.addEventListener("click", (e) => {
        if ($("filterPanel").hidden) return;
        const wrap = document.querySelector(".lb-filter-wrap");
        if (!e.composedPath().includes(wrap)) $("filterPanel").hidden = true;
    });
    $("filterGroups").addEventListener("click", (e) => {
        const head = e.target.closest(".lb-fg-head");
        if (!head) return;
        head.classList.toggle("open");
        $("fgb_" + head.dataset.fg).classList.toggle("open");
    });

    $("btnFilterApply").addEventListener("click", () => {
        const f = cur().filters;
        ["jk", "pendidikan", "riwayat", "pungli", "info"].forEach(k => {
            f[k] = Array.from(document.querySelectorAll(`#filterGroups input[data-key="${k}"]:checked`)).map(c => c.value);
        });
        f.referensi = ($("fltReferensi")?.value || "").trim();
        f.dari = tglPending.dari;
        f.sampai = tglPending.sampai;
        cur().page = 1;
        $("filterPanel").hidden = true;
        updateFilterBadge();
        loadPage();
    });

    $("btnFilterReset").addEventListener("click", () => {
        cur().filters = { jk: [], pendidikan: [], riwayat: [], pungli: [], info: [], referensi: "", dari: "", sampai: "" };
        cur().page = 1;
        renderFilterGroups();
        updateFilterBadge();
        loadPage();
    });
}

function updateFilterBadge() {
    const f = cur().filters;
    const n = ["jk", "pendidikan", "riwayat", "pungli", "info"].reduce((s, k) => s + f[k].length, 0) + (f.referensi ? 1 : 0) + ((f.dari || f.sampai) ? 1 : 0);
    $("filterBadge").textContent = n;
    $("filterBadge").hidden = n === 0;
}

// ===================================================
// KELOMPOK 8: MEMUAT DATA
// Fungsi: mengambil 50 baris untuk halaman aktif lewat fungsi database.
// Urutan diatur database: Waiting List = tanggal lamaran terlama di atas,
// History = tanggal pemanggilan terbaru di atas.
// ===================================================
async function loadPage() {
    const tab = state.tab;
    const st = state[tab];
    const my = ++state.reqId;
    $("tblBody").innerHTML = `<tr class="lb-empty"><td colspan="13"><i class="fa-solid fa-spinner fa-spin"></i> Memuat data...</td></tr>`;

    try {
        const f = st.filters;
        const { data, error } = await rpc(RPC_LIST, {
            p: {
                tab, search: st.search,
                jk: f.jk, pendidikan: f.pendidikan, dari: f.dari, sampai: f.sampai,
                riwayat: f.riwayat, pungli: f.pungli, info: f.info, referensi: f.referensi,
                page: st.page, page_size: ROWS_PER_PAGE
            }
        });
        if (my !== state.reqId) return;
        if (error) throw error;

        st.rows = (data && data.rows) || [];
        st.total = Number((data && data.total) || 0);
        st.loaded = true;

        const totalPages = Math.ceil(st.total / ROWS_PER_PAGE);
        if (totalPages > 0 && st.page > totalPages) { st.page = totalPages; return loadPage(); }

        $(tab === "waiting" ? "cntWaiting" : "cntHistory").textContent = `(${st.total})`;
        renderTableHead();
        renderBody();
        renderPagination();
    } catch (err) {
        if (my !== state.reqId) return;
        console.error("Gagal memuat data lamaran:", err);
        $("tblBody").innerHTML = `<tr class="lb-empty"><td colspan="13">Gagal memuat data: ${esc(err.message)}</td></tr>`;
    }
}

// ===================================================
// KELOMPOK 9: TAMPILAN TABEL
// Fungsi: kolom dibuat sesuai tab. Tabel memakai lebar tetap mengikuti layar
// (tanpa scroll samping); di layar kecil kolom Alamat/Referensi (<1000px)
// lalu Jenis Kelamin/Pendidikan/Usia (<640px) disembunyikan supaya Nama dan
// No Telp tetap terlihat. Data lengkap ada di modal detail.
// Klik No Telp = salin nomor; klik baris = modal detail.
// ===================================================
function columnDefs() {
    const cols = [];
    if (isWaiting()) cols.push({ k: "chk", cls: "lb-c" });
    cols.push({ k: "no", label: "No", cls: "lb-c" });
    if (isWaiting()) cols.push({ k: "tglLamar", label: "Tanggal Lamaran", cls: "lb-c" });
    if (!isWaiting()) cols.push({ k: "tgl", label: "Tanggal Pemanggilan", cls: "lb-c" });
    cols.push({ k: "nama", label: "Nama" });
    cols.push({ k: "alamat", label: "Alamat", cls: "hide-md lb-alamat" });
    cols.push({ k: "jk", label: "Jenis Kelamin", cls: "hide-sm lb-c" });
    cols.push({ k: "pend", label: "Pendidikan", cls: "hide-sm lb-c" });
    cols.push({ k: "usia", label: "Usia", cls: "hide-sm lb-c" });
    cols.push({ k: "info", label: "Informasi", cls: "hide-md lb-ref" });
    cols.push({ k: "ref", label: "Referensi", cls: "hide-md lb-ref" });
    cols.push({ k: "telp", label: "No Telp" });
    cols.push({ k: "riw", label: "Riwayat Kerja", cls: "lb-c" });
    return cols;
}

function renderTableHead() {
    const cols = columnDefs();
    $("tblCols").innerHTML = "";   // lebar kolom otomatis mengikuti isi dan judul
    $("tblHead").innerHTML = cols.map(c => {
        if (c.k === "chk") return `<th class="${c.cls}"><input type="checkbox" id="chkAll" title="Pilih semua baris di halaman ini"></th>`;
        return `<th class="${c.cls || ""}">${esc(c.label)}</th>`;
    }).join("");
}

function renderBody() {
    const st = cur();
    const cols = columnDefs();
    const tbody = $("tblBody");
    if (st.rows.length === 0) {
        const filtered = st.search || Object.values(st.filters).some(v => Array.isArray(v) ? v.length : v);
        tbody.innerHTML = `<tr class="lb-empty"><td colspan="${cols.length}">${filtered ? "Tidak ada data yang cocok dengan pencarian / filter." : (isWaiting() ? "Belum ada pelamar di Waiting List." : "Belum ada riwayat pemanggilan.")}</td></tr>`;
        syncCheckAll();
        return;
    }

    const start = (st.page - 1) * ROWS_PER_PAGE;
    const dash = `<span class="lb-dash">-</span>`;
    tbody.innerHTML = st.rows.map((r, i) => {
        const sel = state.selected.has(String(r.id));
        const cells = cols.map(c => {
            const cl = c.cls || "";
            switch (c.k) {
                case "chk": return `<td class="${cl}"><input type="checkbox" class="row-chk" data-id="${esc(r.id)}" ${sel ? "checked" : ""}></td>`;
                case "no": return `<td class="${cl}">${start + i + 1}</td>`;
                case "tglLamar": return `<td class="lb-c">${esc(fmtTglLamaran(r.created_at))}</td>`;
                case "tgl": return `<td class="lb-c">${esc(fmtTgl(r.tanggal_pemanggilan))}</td>`;
                case "nama": return `<td>${esc(titleCase(r.nama))}</td>`;
                case "alamat": return `<td class="${cl}">${esc(r.alamat)}</td>`;
                case "jk": return `<td class="${cl}">${esc(r.jenis_kelamin)}</td>`;
                case "pend": return `<td class="${cl}">${esc(r.pendidikan)}</td>`;
                case "usia": return `<td class="${cl}">${esc(r.usia)}</td>`;
                case "info": return `<td class="${cl}">${r.info_loker ? esc(infoShort(r.info_loker)) : dash}</td>`;
                case "ref": return `<td class="${cl}">${r.referensi ? esc(titleCase(r.referensi)) : dash}</td>`;
                case "telp": return `<td class="lb-telp lb-c" data-telp="${esc(digits(r.no_telp))}" title="Klik untuk menyalin">${esc(fmtTelp(r.no_telp))}</td>`;
                case "riw": return `<td class="${cl}">${r.pernah_di_dmb ? '<i class="fa-solid fa-check lb-ok"></i>' : dash}</td>`;
                default: return "<td></td>";
            }
        }).join("");
        return `<tr class="lb-row${sel ? " sel" : ""}" data-id="${esc(r.id)}">${cells}</tr>`;
    }).join("");
    syncCheckAll();
}

function setupTable() {
    $("tblBody").addEventListener("click", (e) => {
        const tr = e.target.closest("tr.lb-row");
        if (!tr) return;

        // Centang baris
        if (e.target.classList.contains("row-chk")) {
            const id = e.target.dataset.id;
            if (e.target.checked) state.selected.add(id); else state.selected.delete(id);
            tr.classList.toggle("sel", e.target.checked);
            syncCheckAll();
            updatePanggilButton();
            return;
        }
        // Salin No Telp
        const telp = e.target.closest(".lb-telp");
        if (telp) { copyText(telp.dataset.telp); return; }

        const row = cur().rows.find(r => String(r.id) === tr.dataset.id);
        if (row) openDetail(row);
    });

    // Centang semua baris di halaman yang tampil (header tabel dibuat ulang JS, jadi pakai delegasi)
    $("tblHead").addEventListener("change", (e) => {
        if (e.target.id !== "chkAll") return;
        cur().rows.forEach(r => {
            if (e.target.checked) state.selected.add(String(r.id)); else state.selected.delete(String(r.id));
        });
        renderBody();
        updatePanggilButton();
    });
}

function syncCheckAll() {
    const all = $("chkAll");
    if (!all) return;
    const rows = cur().rows;
    const n = rows.filter(r => state.selected.has(String(r.id))).length;
    all.checked = rows.length > 0 && n === rows.length;
    all.indeterminate = n > 0 && n < rows.length;
    all.disabled = rows.length === 0;
}

async function copyText(text) {
    if (!text) return;
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const ta = document.createElement("textarea");   // cadangan untuk browser/koneksi non-HTTPS
            ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
            document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
        }
        showToast(`Nomor ${fmtTelp(text)} disalin`);
    } catch (err) {
        console.error("Gagal menyalin:", err);
        showToast("Gagal menyalin nomor");
    }
}

// ===================================================
// KELOMPOK 10: PAGINATION (maks 50 baris per halaman)
// ===================================================
function renderPagination() {
    const st = cur();
    const box = $("pagination");
    const totalPages = Math.ceil(st.total / ROWS_PER_PAGE);
    if (totalPages <= 1) {
        box.innerHTML = st.total > 0 ? `<span class="lb-pag-info">${st.total} data</span>` : "";
        return;
    }
    let html = `<button data-nav="prev" ${st.page === 1 ? "disabled" : ""}><i class="fa-solid fa-chevron-left"></i></button>`;
    const maxVisible = 5;
    let a = Math.max(1, st.page - Math.floor(maxVisible / 2));
    let b = Math.min(totalPages, a + maxVisible - 1);
    if (b - a < maxVisible - 1) a = Math.max(1, b - maxVisible + 1);
    for (let i = a; i <= b; i++) html += `<button data-page="${i}" class="${i === st.page ? "active" : ""}">${i}</button>`;
    html += `<button data-nav="next" ${st.page === totalPages ? "disabled" : ""}><i class="fa-solid fa-chevron-right"></i></button>`;
    html += `<span class="lb-pag-info">${st.total} data</span>`;
    box.innerHTML = html;

    box.querySelectorAll("[data-page]").forEach(btn => btn.addEventListener("click", () => { st.page = parseInt(btn.dataset.page, 10); loadPage(); }));
    box.querySelector('[data-nav="prev"]').onclick = () => { if (st.page > 1) { st.page--; loadPage(); } };
    box.querySelector('[data-nav="next"]').onclick = () => { if (st.page < totalPages) { st.page++; loadPage(); } };
}

// ===================================================
// KELOMPOK 11: MODAL DETAIL PELAMAR
// Fungsi: menampilkan data lengkap. Deskripsi dan Referensi hanya tampil
// jika ada isinya; Tanggal Pemanggilan hanya di tab History.
// ===================================================
function openDetail(r) {
    const rows = [
        ["No KTP", fmtKtp(r.nik_ktp)],
        ["Nama", titleCase(r.nama)],
        ["Alamat", r.alamat],
        ["Jenis Kelamin", r.jenis_kelamin],
        ["Pendidikan", r.pendidikan],
        ["Usia", `${r.usia} tahun`],
        ["Riwayat Kerja", r.pernah_di_dmb ? "Pernah Bekerja" : "Baru"]
    ];
    if (r.deskripsi_pernah_di_dmb) rows.push(["Deskripsi Riwayat Kerja", r.deskripsi_pernah_di_dmb]);
    if (r.info_loker) rows.push(["Informasi", infoShort(r.info_loker)]);
    if (r.referensi) rows.push(["Referensi", titleCase(r.referensi)]);
    if (r.deskripsi_referensi) rows.push(["Deskripsi Referensi", r.deskripsi_referensi]);

    let html = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    html += `<dt>Potensi Pungli</dt><dd>${r.is_pungli ? '<span class="lb-tag lb-tag-red">Ya</span>' : '<span class="lb-tag lb-tag-green">Tidak</span>'}</dd>`;
    if (r.deskripsi_is_pungli) html += `<dt>Deskripsi Pungli</dt><dd>${esc(r.deskripsi_is_pungli)}</dd>`;
    if (isWaiting()) html += `<dt>Tanggal Lamaran</dt><dd>${esc(fmtTglLamaran(r.created_at))}</dd>`;
    if (!isWaiting()) html += `<dt>Tanggal Pemanggilan</dt><dd>${esc(fmtTgl(r.tanggal_pemanggilan))}</dd>`;

    $("detailBody").innerHTML = html;
    bootstrap.Modal.getOrCreateInstance($("modalDetail")).show();
}

// ===================================================
// KELOMPOK 12: PANGGIL KARYAWAN (khusus Waiting List)
// Fungsi: tombol muncul saat ada baris dicentang. Modal meminta tanggal
// pemanggilan yang berlaku untuk SEMUA baris terpilih. Database mengubah
// is_active menjadi false dan mengisi tanggal pemanggilan dalam satu transaksi.
// ===================================================
function updatePanggilButton() {
    const n = state.selected.size;
    $("btnPanggil").hidden = !(isWaiting() && n > 0);
    $("btnPanggilText").textContent = `Panggil Karyawan (${n})`;
    $("btnReject").hidden = !(isWaiting() && n > 0);
    $("btnRejectText").textContent = `Reject (${n})`;
}

function setupPanggil() {
    $("btnPanggil").addEventListener("click", () => {
        const n = state.selected.size;
        if (n === 0) return;
        $("panggilInfo").textContent = `${n} pelamar terpilih akan dipindahkan ke History dengan tanggal pemanggilan yang sama.`;
        $("inputTglPanggil").value = todayIso();
        $("panggilMsg").classList.add("d-none");
        bootstrap.Modal.getOrCreateInstance($("modalPanggil")).show();
    });
    $("btnPanggilSubmit").addEventListener("click", submitPanggil);
    $("btnReject").addEventListener("click", submitReject);
}

// ===================================================
// KELOMPOK 13: REJECT (khusus Waiting List)
// Fungsi: mengubah is_reject menjadi true untuk baris yang dicentang.
// Data yang di-reject tidak tampil lagi di Waiting List maupun History.
// ===================================================
async function submitReject() {
    const n = state.selected.size;
    if (n === 0 || state.calling) return;
    if (!confirm(`Reject ${n} pelamar?\n\nData akan hilang dari Waiting List dan History.`)) return;

    const btn = $("btnReject");
    state.calling = true;
    btn.disabled = true;
    try {
        const ids = Array.from(state.selected).map(Number);
        const { data, error } = await rpc(RPC_TOLAK, { p: { ids } });
        if (error) throw error;
        state.selected.clear();
        updatePanggilButton();
        showToast(`${(data && data.jumlah) ?? ids.length} pelamar di-reject`);
        await loadPage();
    } catch (err) {
        console.error("Gagal reject:", err);
        alert("Gagal reject: " + (err.message || err));
    } finally {
        state.calling = false;
        btn.disabled = false;
    }
}

async function submitPanggil() {
    if (state.calling) return;
    const tgl = $("inputTglPanggil").value;
    const box = $("panggilMsg");
    if (!tgl) { box.textContent = "Tanggal pemanggilan wajib diisi."; box.classList.remove("d-none"); return; }

    const ids = Array.from(state.selected).map(Number);
    const btn = $("btnPanggilSubmit");
    const orig = btn.innerHTML;
    state.calling = true;
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Memproses...`;
    box.classList.add("d-none");

    try {
        const { data, error } = await rpc(RPC_PANGGIL, { p: { ids, tanggal: tgl } });
        if (error) throw error;
        if (data && data.success === false) throw new Error(data.message || "Gagal memproses.");

        bootstrap.Modal.getOrCreateInstance($("modalPanggil")).hide();
        state.selected.clear();
        state.history.loaded = false;          // History dimuat ulang saat dibuka
        updatePanggilButton();
        showToast(`${(data && data.jumlah) ?? ids.length} pelamar dipanggil`);
        await loadPage();
    } catch (err) {
        console.error("Gagal memproses panggilan:", err);
        box.textContent = "Gagal memproses: " + (err.message || err);
        box.classList.remove("d-none");
    } finally {
        state.calling = false;
        btn.disabled = false;
        btn.innerHTML = orig;
    }
}