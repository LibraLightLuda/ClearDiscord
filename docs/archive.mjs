import { unzipSync } from './vendor/fflate.mjs';

export const MAX_ZIP_SIZE = 128 * 1024 * 1024;
const MAX_ENTRY_SIZE = 64 * 1024 * 1024;
const MAX_MESSAGES = 150_000;
const MAX_CHARACTERS = 12_000_000;
const SNOWFLAKE = /^\d{16,20}$/;
const CHANNEL_FILE = /(?:^|\/)messages\/c?(\d{16,20})\/(channel\.json|messages\.json|messages\.csv)$/i;
const INDEX_FILE = /(?:^|\/)messages\/index\.json$/i;
const TEXT = new TextDecoder('utf-8', { fatal: true });
const DISCORD_EPOCH = 1420070400000n;
const MAX_UNSIGNED_64 = (1n << 64n) - 1n;

function parseJson(content) {
  // Preserve snowflakes exported as JSON numbers before JSON.parse rounds them.
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?/g;
  return JSON.parse(content.replace(tokens, token => SNOWFLAKE.test(token) ? '"' + token + '"' : token));
}

function* csvRows(content) {
  let columns = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < content.length; index++) {
    const character = content[index];
    if (character === '"' && (quoted || !field)) {
      if (quoted && content[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (character === ',' || character === '\r' || character === '\n')) {
      columns.push(field);
      if (columns.length > 128) throw new Error('CSV 메시지 형식이 올바르지 않습니다.');
      field = '';
      if (character !== ',') {
        yield columns;
        columns = [];
        if (character === '\r' && content[index + 1] === '\n') index++;
      }
    } else {
      field += character;
      if (field.length > 1_000_000) throw new Error('CSV 메시지 한 건의 크기가 너무 큽니다.');
    }
  }
  if (quoted) throw new Error('CSV 메시지 파일이 중간에 잘렸습니다.');
  if (columns.length || field) yield [...columns, field];
}

function* csvMessages(content) {
  const rows = csvRows(content);
  const headers = rows.next().value;
  if (!headers) return;
  const columns = headers.map(value => value.trim().toLowerCase());
  const id = columns.indexOf('id');
  const body = columns.indexOf('contents');
  const timestamp = columns.indexOf('timestamp');
  const attachments = columns.indexOf('attachments');
  if (id < 0 || body < 0) throw new Error('CSV 메시지의 ID 또는 Contents 열이 없습니다.');
  for (const row of rows) {
    yield { id: row[id], contents: row[body], timestamp: row[timestamp], attachments: row[attachments] };
  }
}

function value(input) {
  return typeof input === 'string' || typeof input === 'number' ? String(input) : '';
}

function attachmentText(input) {
  if (!Array.isArray(input)) return value(input);
  return input.map(item => {
    if (item && typeof item === 'object') return value(item.url) || '첨부파일';
    return value(item);
  }).filter(Boolean).join('\n');
}

function messageTime(timestamp, id) {
  const numeric = BigInt(id);
  if (numeric > MAX_UNSIGNED_64) throw new Error('메시지 ID 범위가 올바르지 않습니다.');
  const iso = value(timestamp).trim().replace(' ', 'T');
  const time = Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + 'Z');
  return Number.isFinite(time) ? time : Number((numeric >> 22n) + DISCORD_EPOCH);
}

function readChannel(channel, data) {
  channel.name = value(data?.name);
  channel.guildName = value(data?.guild?.name);
  const guildId = value(data?.guild_id || data?.guild?.id || data?.guild);
  channel.guild = SNOWFLAKE.test(guildId) ? guildId : '';
  const type = value(data?.type).toUpperCase();
  channel.direct = !channel.guild && (['1', '3', 'DM', 'GROUP_DM', 'GROUP DM', 'DIRECT_MESSAGE'].includes(type)
    || Array.isArray(data?.recipients));
}

export function channelTitle(channel) {
  const name = channel.name || channel.id;
  if (channel.direct) return 'DM · ' + name;
  if (channel.guildName) return channel.guildName + ' · #' + name;
  return channel.guild ? '#' + name : name;
}

export function messageUrl(message) {
  const target = message.channel.guild || (message.channel.direct ? '@me' : '');
  if (!target) return '';
  return 'https://discord.com/channels/' + target + '/' + message.channel.id + '/' + message.id;
}

export function readArchive(bytes) {
  if (bytes.length > MAX_ZIP_SIZE) throw new Error('압축된 ZIP 크기가 128 MiB를 넘었습니다.');
  let files;
  let selectedSize = 0;
  let limitReached = false;
  try {
    files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        const path = name.replaceAll('\\', '/');
        if (!CHANNEL_FILE.test(path) && !INDEX_FILE.test(path)) return false;
        selectedSize += originalSize;
        if (originalSize > MAX_ENTRY_SIZE || selectedSize > MAX_ZIP_SIZE) {
          limitReached = true;
          throw new Error();
        }
        return true;
      },
    });
  } catch {
    if (limitReached) throw new Error('메시지 파일의 압축 해제 크기가 처리 한도를 넘었습니다.');
    throw new Error('올바른 ZIP 파일인지 확인해 주세요.');
  }

  const channels = new Map();
  const messages = new Map();
  let names = {};
  let found = false;
  let characters = 0;
  for (const [path, bytes] of Object.entries(files)) {
    const file = CHANNEL_FILE.exec(path.replaceAll('\\', '/'));
    let content;
    let metadata;
    try {
      content = TEXT.decode(bytes);
      if (!file || file[2].toLowerCase().endsWith('.json')) metadata = parseJson(content);
    } catch {
      throw new Error('Discord 데이터 패키지의 JSON 또는 파일 인코딩을 읽을 수 없습니다.');
    }
    if (!file) {
      names = metadata ?? {};
      continue;
    }
    const [, channelId, rawFilename] = file;
    const filename = rawFilename.toLowerCase();
    if (!channels.has(channelId)) channels.set(channelId, { id: channelId, name: '', guild: '', direct: false });
    const channel = channels.get(channelId);
    if (filename === 'channel.json') {
      readChannel(channel, metadata);
      continue;
    }

    found = true;
    const rows = filename.endsWith('.csv') ? csvMessages(content) : metadata;
    if (!rows || (!Array.isArray(rows) && filename.endsWith('.json'))) {
      throw new Error('메시지 JSON이 목록 형식이 아닙니다.');
    }
    for (const row of rows) {
      const normalized = Object.fromEntries(Object.entries(row ?? {}).map(([key, raw]) => [key.toLowerCase(), raw]));
      const id = value(normalized.id);
      const body = value(normalized.contents ?? normalized.content);
      const attachments = attachmentText(normalized.attachments);
      if (!id.trim() && !body.trim() && !attachments.trim()) continue;
      if (!SNOWFLAKE.test(id)) throw new Error('메시지 ID 형식이 올바르지 않습니다.');
      if (messages.has(id)) continue;
      characters += body.length + attachments.length;
      if (messages.size >= MAX_MESSAGES || characters > MAX_CHARACTERS) {
        throw new Error('한 번에 불러올 수 있는 메시지 크기를 넘었습니다.');
      }
      messages.set(id, { id, channel, body, attachments, time: messageTime(normalized.timestamp, id) });
    }
  }
  if (!found) throw new Error('ZIP에서 Discord의 messages 폴더를 찾을 수 없습니다.');
  for (const channel of channels.values()) {
    if (!channel.name) channel.name = value(names[channel.id]);
  }
  return [...messages.values()].sort((a, b) => b.time - a.time);
}

export function localDay(value, offset = 0) {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day + offset);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function filterMessages(rows, { query = '', channel = '', since = null, until = null,
  attachments = false, links = false } = {}) {
  const text = query.trim().toLowerCase();
  return rows.filter(row => (!channel || row.channel.id === channel)
    && (since === null || row.time >= since) && (until === null || row.time < until)
    && (!attachments || row.attachments.trim()) && (!links || /https?:\/\/\S+/i.test(row.body))
    && (!text || row.body.toLowerCase().includes(text)));
}

export function makeBackup(rows) {
  return JSON.stringify([...rows].sort((a, b) => b.time - a.time).map(row => ({
    id: row.id,
    timestamp: new Date(row.time).toISOString(),
    channel_id: row.channel.id,
    channel: channelTitle(row.channel),
    contents: row.body,
    attachments: row.attachments,
    discord_url: messageUrl(row),
  })), null, 2) + '\n';
}
