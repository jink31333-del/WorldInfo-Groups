// 世界书条目分组
// 在世界书编辑页加一个「分组」按钮：勾选条目合成一组、起名字，每组一键全开 / 全关。
// 分组存在世界书文件自己里（data.extensions.wi_entry_groups），导出、复制世界书时会跟着走。

const MODULE = 'wi_entry_groups';
const BAR_ID = 'wig_bar';
const BTN_ID = 'wig_open_btn';

let activated = false;
let barTimer = null;

const ctx = () => SillyTavern.getContext();

// ---------------------------------------------------------------- 小工具
function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function newId() {
    return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** 编辑页当前打开的世界书名字，没打开就是空字符串 */
function currentBook() {
    const sel = document.getElementById('world_editor_select');
    if (!sel || sel.value === '') return '';
    const opt = sel.options[sel.selectedIndex];
    return opt ? opt.textContent.trim() : '';
}

async function loadBook(name) {
    if (!name) return null;
    const data = await ctx().loadWorldInfo(name);
    if (!data || !data.entries) return null;
    return data;
}

/** 读出分组，顺手去掉已经删掉的条目 */
function getGroups(data) {
    const list = data?.extensions?.[MODULE];
    if (!Array.isArray(list)) return [];
    for (const g of list) {
        g.uids = (Array.isArray(g.uids) ? g.uids : []).filter((uid) => data.entries[uid] !== undefined);
    }
    return list;
}

async function saveGroups(name, data, groups) {
    if (!data.extensions || typeof data.extensions !== 'object') data.extensions = {};
    data.extensions[MODULE] = groups.map((g) => ({ id: g.id, name: g.name, uids: [...new Set(g.uids)] }));
    await ctx().saveWorldInfo(name, data, true);
    refreshEditor(name);
}

/**
 * 编辑页手里拿的是世界书的一份副本，改完以后让它重新载入一次，
 * 不然之后在编辑页改任何条目，都会用旧副本把这次的改动盖掉。
 */
function refreshEditor(name) {
    if (!name || name !== currentBook()) return;
    const c = ctx();
    if (typeof c.reloadWorldInfoEditor === 'function') c.reloadWorldInfoEditor(name);
    else if (window.jQuery) window.jQuery('#world_editor_select').trigger('change');
}

function entryTitle(entry) {
    const c = String(entry.comment || '').trim();
    if (c) return c;
    const keys = Array.isArray(entry.key) ? entry.key.filter(Boolean) : [];
    if (keys.length) return keys.join(', ');
    return `条目 #${entry.uid}`;
}

/** 组的状态：on 全开 / off 全关 / mixed 部分开 / empty 没条目 */
function groupState(data, g) {
    if (!g.uids.length) return 'empty';
    const on = g.uids.filter((uid) => !data.entries[uid].disable).length;
    if (on === g.uids.length) return 'on';
    if (on === 0) return 'off';
    return 'mixed';
}

const STATE_TEXT = { on: '全部开启', off: '全部关闭', mixed: '部分开启', empty: '没有条目' };

/** 一组条目一起开 / 关，同时更新编辑页上看得到的开关 */
async function setGroupEnabled(name, data, g, enabled) {
    for (const uid of g.uids) {
        const entry = data.entries[uid];
        if (!entry) continue;
        entry.disable = !enabled;
        // 从角色卡导入的世界书还带着一份原始数据，和酒馆自己的开关一样一起改
        if (data.originalData && Array.isArray(data.originalData.entries)) {
            const orig = data.originalData.entries.find((x) => x.uid === entry.uid);
            if (orig) orig.enabled = enabled;
        }
        const row = document.querySelector(`#world_popup_entries_list .world_entry[uid="${CSS.escape(String(uid))}"]`);
        if (row) {
            row.classList.toggle('disabledWIEntry', !enabled);
            const sw = row.querySelector('[name="entryKillSwitch"]');
            if (sw) {
                sw.classList.toggle('fa-toggle-on', enabled);
                sw.classList.toggle('fa-toggle-off', !enabled);
            }
        }
    }
    await ctx().saveWorldInfo(name, data, true);
    refreshEditor(name);
}

// ---------------------------------------------------------------- 编辑页上的分组栏
async function renderBar() {
    const list = document.getElementById('world_popup_entries_list');
    let bar = document.getElementById(BAR_ID);
    const name = currentBook();
    if (!list || !name) {
        if (bar) bar.remove();
        return;
    }
    const data = await loadBook(name);
    if (name !== currentBook()) return;
    const groups = data ? getGroups(data) : [];
    if (!bar) {
        bar = document.createElement('div');
        bar.id = BAR_ID;
        list.parentNode.insertBefore(bar, list);
    }
    if (!groups.length) {
        bar.innerHTML = '';
        bar.classList.add('wig_empty');
        return;
    }
    bar.classList.remove('wig_empty');
    bar.innerHTML = groups.map((g) => {
        const st = groupState(data, g);
        const icon = st === 'on' ? 'fa-toggle-on' : st === 'mixed' ? 'fa-circle-half-stroke' : 'fa-toggle-off';
        return `<div class="wig_chip wig_${st} interactable" tabindex="0" data-gid="${esc(g.id)}" title="${esc(g.name)}：${STATE_TEXT[st]}，点一下${st === 'on' ? '全部关闭' : '全部开启'}">
            <i class="fa-solid ${icon}"></i><span class="wig_chip_name">${esc(g.name)}</span><small>${g.uids.length}</small></div>`;
    }).join('') + `<div class="wig_chip wig_manage interactable" tabindex="0" title="管理分组"><i class="fa-solid fa-gear"></i></div>`;

    bar.querySelectorAll('.wig_chip[data-gid]').forEach((chip) => {
        const go = async () => {
            if (chip.classList.contains('wig_busy')) return;
            chip.classList.add('wig_busy');
            try {
                const d = await loadBook(name);
                const g = getGroups(d).find((x) => x.id === chip.dataset.gid);
                if (!g) return;
                const turnOn = groupState(d, g) !== 'on';
                await setGroupEnabled(name, d, g, turnOn);
                toastr.success(`「${g.name}」的 ${g.uids.length} 个条目已全部${turnOn ? '开启' : '关闭'}`, '', { timeOut: 1800 });
            } catch (e) {
                console.error('[世界书条目分组]', e);
                toastr.error('切换失败：' + (e?.message || e));
            } finally {
                chip.classList.remove('wig_busy');
                renderBar();
            }
        };
        chip.addEventListener('click', go);
        chip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    const m = bar.querySelector('.wig_manage');
    m.addEventListener('click', () => openManager());
    m.addEventListener('keydown', (e) => { if (e.key === 'Enter') openManager(); });
}

function scheduleBar(delay = 150) {
    clearTimeout(barTimer);
    barTimer = setTimeout(() => renderBar().catch((e) => console.error('[世界书条目分组]', e)), delay);
}

// ---------------------------------------------------------------- 管理窗口
async function openManager() {
    const name = currentBook();
    if (!name) {
        toastr.info('先在上面选一本世界书');
        return;
    }
    const data = await loadBook(name);
    if (!data) {
        toastr.error('读不到这本世界书');
        return;
    }
    const { Popup, POPUP_TYPE } = ctx();
    const root = document.createElement('div');
    root.className = 'wig_popup';
    const popup = new Popup(root, POPUP_TYPE.TEXT, '', { okButton: '关闭', wide: true, large: true, allowVerticalScrolling: true });

    const showList = () => renderList(root, name, data, { edit: (g) => showEdit(g), refresh: showList });
    const showEdit = (g) => renderEdit(root, name, data, g, { back: showList });
    showList();
    await popup.show();
    scheduleBar(0);
}

function renderList(root, name, data, nav) {
    const groups = getGroups(data);
    root.innerHTML = `
        <h3 class="wig_title"><i class="fa-solid fa-layer-group"></i> 「${esc(name)}」的条目分组</h3>
        <div class="wig_hint">把条目合成一组，就能一键全开、全关。一个条目可以同时在好几个组里。</div>
        <div class="wig_groups">${groups.length ? groups.map((g) => {
            const st = groupState(data, g);
            return `<div class="wig_group wig_${st}" data-gid="${esc(g.id)}">
                <div class="wig_group_main">
                    <div class="wig_group_name">${esc(g.name)}</div>
                    <div class="wig_group_sub">${g.uids.length} 个条目 · ${STATE_TEXT[st]}</div>
                </div>
                <div class="menu_button wig_on interactable" tabindex="0" title="这一组全部开启"><i class="fa-solid fa-toggle-on"></i> 全开</div>
                <div class="menu_button wig_off interactable" tabindex="0" title="这一组全部关闭"><i class="fa-solid fa-toggle-off"></i> 全关</div>
                <div class="menu_button fa-solid fa-pen wig_edit interactable" tabindex="0" title="改名字、增减条目"></div>
                <div class="menu_button fa-solid fa-trash-can wig_del redWarningBG interactable" tabindex="0" title="删掉这个分组（条目本身不会删）"></div>
            </div>`;
        }).join('') : '<div class="wig_empty_text">还没有分组</div>'}</div>
        <div class="menu_button wig_new interactable" tabindex="0"><i class="fa-solid fa-plus"></i> 新建分组</div>`;

    const click = (el, fn) => {
        el.addEventListener('click', fn);
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    };
    click(root.querySelector('.wig_new'), () => nav.edit(null));
    root.querySelectorAll('.wig_group').forEach((row) => {
        const g = groups.find((x) => x.id === row.dataset.gid);
        click(row.querySelector('.wig_on'), async () => { await setGroupEnabled(name, data, g, true); nav.refresh(); scheduleBar(0); });
        click(row.querySelector('.wig_off'), async () => { await setGroupEnabled(name, data, g, false); nav.refresh(); scheduleBar(0); });
        click(row.querySelector('.wig_edit'), () => nav.edit(g));
        click(row.querySelector('.wig_del'), async () => {
            const { Popup } = ctx();
            const ok = await Popup.show.confirm('删除分组', `删掉「${esc(g.name)}」这个分组？里面的条目不会被删，开关状态也不变。`);
            if (!ok) return;
            await saveGroups(name, data, groups.filter((x) => x !== g));
            nav.refresh();
            scheduleBar(0);
        });
    });
}

function renderEdit(root, name, data, group, nav) {
    const groups = getGroups(data);
    const selected = new Set(group ? group.uids.map(String) : []);
    const entries = Object.values(data.entries).sort((a, b) => (a.displayIndex ?? a.order ?? 0) - (b.displayIndex ?? b.order ?? 0) || a.uid - b.uid);
    const tagsOf = (uid) => groups.filter((g) => g !== group && g.uids.map(String).includes(String(uid))).map((g) => g.name);

    root.innerHTML = `
        <h3 class="wig_title"><i class="fa-solid fa-layer-group"></i> ${group ? '编辑分组' : '新建分组'}</h3>
        <label class="wig_label">分组名字</label>
        <input class="text_pole wig_name" maxlength="40" placeholder="比如：主角设定、天气系统" value="${esc(group ? group.name : '')}">
        <div class="wig_tools">
            <input class="text_pole wig_search" placeholder="搜条目标题或关键词">
            <label class="checkbox_label wig_only"><input type="checkbox" class="wig_ungrouped"><span>只看还没分组的</span></label>
        </div>
        <div class="wig_tools wig_tools2">
            <span class="wig_count"></span>
            <span class="wig_spacer"></span>
            <div class="menu_button wig_all interactable" tabindex="0">全选看得到的</div>
            <div class="menu_button wig_none interactable" tabindex="0">全不选</div>
        </div>
        <div class="wig_entries">${entries.length ? entries.map((e) => {
            const tags = tagsOf(e.uid);
            const keys = (Array.isArray(e.key) ? e.key : []).filter(Boolean).join(', ');
            return `<label class="wig_entry" data-uid="${esc(e.uid)}" data-search="${esc((entryTitle(e) + ' ' + keys).toLowerCase())}" data-grouped="${tags.length ? 1 : 0}">
                <input type="checkbox" ${selected.has(String(e.uid)) ? 'checked' : ''}>
                <span class="wig_dot ${e.disable ? 'is-off' : 'is-on'}" title="${e.disable ? '现在是关着的' : '现在是开着的'}"></span>
                <span class="wig_entry_main"><span class="wig_entry_title">${esc(entryTitle(e))}</span>${keys && e.comment ? `<span class="wig_entry_keys">${esc(keys)}</span>` : ''}</span>
                ${tags.map((t) => `<span class="wig_tag">${esc(t)}</span>`).join('')}
            </label>`;
        }).join('') : '<div class="wig_empty_text">这本世界书还没有条目</div>'}</div>
        <div class="wig_footer">
            <div class="menu_button wig_cancel interactable" tabindex="0">返回</div>
            <div class="menu_button wig_save interactable" tabindex="0"><i class="fa-solid fa-check"></i> 保存分组</div>
        </div>`;

    const $q = (s) => root.querySelector(s);
    const rows = [...root.querySelectorAll('.wig_entry')];
    const updateCount = () => { $q('.wig_count').textContent = `已选 ${selected.size} 个`; };
    const filter = () => {
        const kw = $q('.wig_search').value.trim().toLowerCase();
        const only = $q('.wig_ungrouped').checked;
        rows.forEach((r) => {
            const show = (!kw || r.dataset.search.includes(kw)) && (!only || r.dataset.grouped === '0' || selected.has(r.dataset.uid));
            r.style.display = show ? '' : 'none';
        });
    };
    rows.forEach((r) => r.querySelector('input').addEventListener('change', (ev) => {
        if (ev.target.checked) selected.add(r.dataset.uid); else selected.delete(r.dataset.uid);
        updateCount();
    }));
    $q('.wig_search').addEventListener('input', filter);
    $q('.wig_ungrouped').addEventListener('change', filter);
    $q('.wig_all').addEventListener('click', () => {
        rows.forEach((r) => { if (r.style.display !== 'none') { r.querySelector('input').checked = true; selected.add(r.dataset.uid); } });
        updateCount();
    });
    $q('.wig_none').addEventListener('click', () => {
        rows.forEach((r) => { r.querySelector('input').checked = false; });
        selected.clear();
        updateCount();
    });
    $q('.wig_cancel').addEventListener('click', () => nav.back());
    $q('.wig_save').addEventListener('click', async () => {
        const gname = $q('.wig_name').value.trim();
        if (!gname) { toastr.warning('给这个分组起个名字'); $q('.wig_name').focus(); return; }
        if (groups.some((g) => g !== group && g.name === gname)) { toastr.warning('已经有同名的分组了'); return; }
        if (!selected.size) { toastr.warning('至少选一个条目'); return; }
        const uids = entries.filter((e) => selected.has(String(e.uid))).map((e) => e.uid);
        let next;
        if (group) next = groups.map((g) => (g === group ? { ...g, name: gname, uids } : g));
        else next = [...groups, { id: newId(), name: gname, uids }];
        await saveGroups(name, data, next);
        toastr.success(`分组「${gname}」已保存，${uids.length} 个条目`, '', { timeOut: 1800 });
        nav.back();
        scheduleBar(0);
    });
    // 名字输入框里按键不要触发酒馆的快捷键
    root.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
    updateCount();
    setTimeout(() => $q('.wig_name').focus(), 50);
}

// ---------------------------------------------------------------- 斜杠命令：/wigroup 组名 on|off|toggle
function registerCommand() {
    const c = ctx();
    if (!c.SlashCommandParser || !c.SlashCommand) return;
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, SlashCommandNamedArgument, ARGUMENT_TYPE } = c;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'wigroup',
        helpString: '开关一个世界书条目分组。例：<code>/wigroup book=我的世界书 state=off 天气系统</code>。不写 book 就用编辑页当前打开的世界书；state 可以是 on、off、toggle，默认 toggle。',
        namedArgumentList: [
            SlashCommandNamedArgument.fromProps({ name: 'book', description: '世界书名字', typeList: [ARGUMENT_TYPE.STRING] }),
            SlashCommandNamedArgument.fromProps({ name: 'state', description: 'on / off / toggle', typeList: [ARGUMENT_TYPE.STRING], defaultValue: 'toggle', enumList: ['on', 'off', 'toggle'] }),
        ],
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: '分组名字', typeList: [ARGUMENT_TYPE.STRING], isRequired: true }),
        ],
        callback: async (args, value) => {
            const book = String(args.book || '').trim() || currentBook();
            const gname = String(value || '').trim();
            const data = await loadBook(book);
            if (!data) { toastr.warning(`找不到世界书「${book}」`); return ''; }
            const g = getGroups(data).find((x) => x.name === gname);
            if (!g) { toastr.warning(`「${book}」里没有叫「${gname}」的分组`); return ''; }
            const s = String(args.state || 'toggle').toLowerCase();
            const on = s === 'on' ? true : s === 'off' ? false : groupState(data, g) !== 'on';
            await setGroupEnabled(book, data, g, on);
            if (book === currentBook()) scheduleBar(0);
            return on ? 'on' : 'off';
        },
    }));
}

// ---------------------------------------------------------------- 启动
function addButton() {
    if (document.getElementById(BTN_ID)) return true;
    // 「新建条目 ＋」按钮；不同版本的酒馆里 id 可能不一样，找不到就退而求其次
    const anchor = document.getElementById('world_popup_new')
        || document.querySelector('#world_popup .fa-plus.menu_button')
        || document.getElementById('world_refresh');
    if (!anchor) return false;
    const btn = document.createElement('div');
    btn.id = BTN_ID;
    btn.className = 'menu_button fa-solid fa-layer-group interactable';
    btn.tabIndex = 0;
    btn.title = '条目分组：把条目合成一组，一键全开 / 全关';
    btn.addEventListener('click', () => openManager());
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openManager(); } });
    anchor.insertAdjacentElement('afterend', btn);
    return true;
}

export function onActivate() {
    if (activated) return;
    activated = true;
    console.log('[世界书条目分组] 已启动');
    const c = ctx();
    const eventSource = c.eventSource;
    const eventTypes = c.eventTypes || c.event_types || {};

    if (!addButton()) {
        // 编辑页还没画出来时晚一点再加
        const retry = setInterval(() => { if (addButton()) clearInterval(retry); }, 1000);
        setTimeout(() => clearInterval(retry), 30000);
    }
    // 换世界书：酒馆画完条目后再画分组栏
    const sel = document.getElementById('world_editor_select');
    if (sel) {
        sel.addEventListener('change', () => scheduleBar(400));
        // 下拉框是 select2 时用的是 jQuery 事件
        if (window.jQuery) window.jQuery(sel).on('change.wig', () => scheduleBar(400));
    }
    // 世界书有改动（包括单独点了某个条目的开关）：更新分组栏上的状态
    if (eventSource && eventTypes.WORLDINFO_UPDATED) {
        eventSource.on(eventTypes.WORLDINFO_UPDATED, (name) => {
            if (name === currentBook()) scheduleBar(250);
        });
    }
    try { registerCommand(); } catch (e) { console.warn('[世界书条目分组] 斜杠命令注册失败', e); }
    scheduleBar(800);
}

// 旧版酒馆不会调用 manifest 里的 activate，等页面加载完自己启动一次（新版里重复调用会被忽略）
(function fallbackStart() {
    const start = () => setTimeout(() => { try { onActivate(); } catch (e) { console.error('[世界书条目分组] 启动失败', e); } }, 1500);
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
})();
