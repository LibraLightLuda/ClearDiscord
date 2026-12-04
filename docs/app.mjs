import { MAX_ZIP_SIZE, channelTitle, filterMessages, localDay, makeBackup, messageUrl } from './archive.mjs';

const $ = id => document.getElementById(id);
const PAGE_SIZE = 20;
const number = new Intl.NumberFormat('ko-KR');
const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const labels = new Intl.Collator('ko-KR');
const selected = new Map();
let rows = [];
let matches = [];
let imported = false;
let worker = null;
let page = 0;

function element(tag, text = '', className = '') {
  const result = document.createElement(tag);
  if (text) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function status(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function updateSelection() {
  $('selected-count').textContent = number.format(selected.size) + '건 선택';
  $('backup').disabled = !selected.size || Boolean(worker);
  $('clear').disabled = !selected.size;
  $('select').disabled = !matches.length;
}

function addCard(message, masked) {
  const card = element('li', '', 'panel message');
  const label = element('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selected.has(message.id);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selected.set(message.id, message);
    else selected.delete(message.id);
    updateSelection();
  });
  label.append(checkbox, document.createTextNode(channelTitle(message.channel)));
  card.append(label);
  const meta = date.format(message.time) + (message.attachments.trim() ? ' · 첨부파일 있음' : '');
  card.append(element('p', meta, 'message-meta'));
  const body = masked ? '메시지 본문이 가려져 있습니다.' : message.body || '텍스트가 없는 메시지';
  card.append(element('p', body, 'message-body'));
  const actions = element('div', '', 'message-actions');
  if (!masked && message.body) {
    const full = element('button', '본문 보기', 'simple');
    full.type = 'button';
    full.addEventListener('click', () => {
      $('preview-body').textContent = message.body;
      $('preview').showModal();
    });
    actions.append(full);
  }
  const url = messageUrl(message);
  if (url) {
    const open = element('a', 'Discord에서 열기');
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    actions.append(open);
  } else {
    actions.append(element('span', '원본 주소를 만들 채널 정보가 없습니다.', 'message-meta'));
  }
  card.append(actions);
  return card;
}

function renderResults() {
  if (!imported) return;
  $('results-title').textContent = '검색 결과 ' + number.format(matches.length) + '건';
  $('count').textContent = '가져온 메시지 ' + number.format(rows.length) + '건';
  $('selection').hidden = false;
  $('empty').hidden = Boolean(matches.length);
  $('empty').replaceChildren(element('strong', '조건에 맞는 메시지가 없습니다.'),
    element('p', '검색어, 날짜 또는 채널을 바꿔 다시 검색하세요.'));
  const start = page * PAGE_SIZE;
  const visible = matches.slice(start, start + PAGE_SIZE);
  const masked = $('privacy').checked;
  $('messages').replaceChildren(...visible.map(message => addCard(message, masked)));
  const pages = Math.ceil(matches.length / PAGE_SIZE);
  $('pages').hidden = pages < 2;
  $('prev').disabled = page === 0;
  $('next').disabled = page + 1 >= pages;
  $('page-number').textContent = (page + 1) + ' / ' + pages;
  updateSelection();
}

function focusResults() {
  $('results-title').focus({ preventScroll: true });
  $('results-title').scrollIntoView({ block: 'start' });
}

function applyFilters(jump = false) {
  if (!imported) return;
  const since = localDay($('from').value);
  const through = localDay($('through').value);
  if (since !== null && through !== null && since > through) {
    $('through').setCustomValidity('종료일은 시작일과 같거나 그 이후여야 합니다.');
    $('through').reportValidity();
    return;
  }
  matches = filterMessages(rows, {
    query: $('keyword').value,
    channel: $('channel').value,
    since,
    until: localDay($('through').value, 1),
    attachments: $('attachments').checked,
    links: $('links').checked,
  });
  page = 0;
  renderResults();
  if (jump) focusResults();
}

function onArchive(messages, filename) {
  rows = messages;
  imported = true;
  selected.clear();
  const masked = $('privacy').checked;
  $('filters').reset();
  $('privacy').checked = masked;
  $('through').setCustomValidity('');
  $('filter-fields').disabled = false;
  const channels = new Map(rows.map(row => [row.channel.id, channelTitle(row.channel)]));
  const sorted = [...channels].sort(([, a], [, b]) => labels.compare(a, b));
  $('channel').replaceChildren(new Option('모든 서버 채널 및 DM', ''),
    ...sorted.map(([id, title]) => new Option(title, id)));
  $('hint').textContent = filename;
  $('pick').textContent = '다른 ZIP 파일 불러오기';
  status(number.format(rows.length) + '건을 불러왔습니다. 파일과 메시지는 브라우저 안에서 처리됩니다.');
  applyFilters();
}

function stopImport() {
  worker?.terminate();
  worker = null;
  $('pick').disabled = false;
  updateSelection();
}

function load(file) {
  if (!file || worker) return;
  if (file.size > MAX_ZIP_SIZE) {
    status('압축된 ZIP 크기가 128 MiB를 넘었습니다.', true);
    return;
  }
  try {
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  } catch {
    status('이 브라우저에서 ZIP 처리 기능을 시작할 수 없습니다.', true);
    return;
  }
  $('pick').disabled = true;
  updateSelection();
  status('메시지 목록을 읽는 중…');
  worker.onmessage = ({ data }) => {
    stopImport();
    if (data.error) status(data.error, true);
    else onArchive(data.messages, file.name);
  };
  worker.onerror = () => {
    stopImport();
    status('ZIP 처리에 실패했습니다. 브라우저에서 이 페이지를 다시 열어 주세요.', true);
  };
  worker.postMessage(file);
}

$('pick').addEventListener('click', () => $('archive').click());
$('archive').addEventListener('change', () => {
  load($('archive').files[0]);
  $('archive').value = '';
});
const drop = $('drop');
drop.addEventListener('dragover', event => {
  event.preventDefault();
  if (!worker) drop.classList.add('dragging');
});
drop.addEventListener('dragleave', event => {
  if (!drop.contains(event.relatedTarget)) drop.classList.remove('dragging');
});
drop.addEventListener('drop', event => {
  event.preventDefault();
  drop.classList.remove('dragging');
  load(event.dataTransfer.files[0]);
});
$('filters').addEventListener('submit', event => {
  event.preventDefault();
  applyFilters(true);
});
for (const id of ['from', 'through']) {
  $(id).addEventListener('input', () => $('through').setCustomValidity(''));
}
$('privacy').addEventListener('change', () => renderResults());
$('select').addEventListener('click', () => {
  for (const message of matches) selected.set(message.id, message);
  renderResults();
});
$('clear').addEventListener('click', () => {
  selected.clear();
  renderResults();
});
$('backup').addEventListener('click', () => {
  if (!selected.size) return;
  const archive = new Blob([makeBackup(selected.values())], { type: 'application/json;charset=utf-8' });
  const href = URL.createObjectURL(archive);
  const link = element('a');
  link.href = href;
  link.download = 'ClearDiscord-' + new Date().toLocaleDateString('sv-SE') + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 5000);
  status('선택한 메시지 ' + number.format(selected.size) + '건의 백업 파일을 다운로드했습니다.');
});
for (const [id, offset] of [['prev', -1], ['next', 1]]) {
  $(id).addEventListener('click', () => {
    page += offset;
    renderResults();
    focusResults();
  });
}
$('close-preview').addEventListener('click', () => $('preview').close());
$('preview').addEventListener('close', () => { $('preview-body').textContent = ''; });
