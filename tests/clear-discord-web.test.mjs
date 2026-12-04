import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync, strToU8 } from '../docs/vendor/fflate.mjs';
import { channelTitle, filterMessages, localDay, makeBackup, messageUrl, readArchive } from '../docs/archive.mjs';

const guild = '110000000000000001';
const channel = '110000000000000002';
const dm = '110000000000000003';
const id = '110000000000000004';
const dmId = '110000000000000005';

function zip(files) {
  return zipSync(Object.fromEntries(Object.entries(files).map(([key, value]) => [key, strToU8(value)])));
}

function fixture() {
  return zip({
    ['Package/Messages/c' + channel + '/messages.json']:
      `[{"ID":110000000000000004,"Timestamp":"2026-01-02T10:20:30+09:00","Contents":"사진 https://example.org \\"ID\\": 110000000000000004","Attachments":[{"url":"https://cdn.example.org/photo"}]}]`,
    ['Package/Messages/c' + channel + '/channel.json']: JSON.stringify({ type: 0, name: 'general', guild: { id: guild, name: '서버' } }),
    ['Package/Messages/c' + dm + '/messages.csv']:
      '\ufeffID,Timestamp,Contents,Attachments\r\n' + dmId + ',2025-12-31 23:59:00,"멀티라인,\r\n""인용""",\r\n',
    ['Package/Messages/c' + dm + '/channel.json']: '{"type":1}',
    'Package/Messages/index.json': JSON.stringify({ [dm]: '친구' }),
    'Package/Account/account.json': 'ignored',
  });
}

test('imports JSON and CSV, preserves IDs and links to both server and DM', () => {
  const rows = readArchive(fixture());
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, id);
  assert.equal(new Date(rows[0].time).toISOString(), '2026-01-02T01:20:30.000Z');
  assert.match(rows[0].body, /"ID": 110000000000000004/);
  assert.equal(channelTitle(rows[0].channel), '서버 · #general');
  assert.equal(messageUrl(rows[0]), 'https://discord.com/channels/' + guild + '/' + channel + '/' + id);
  assert.equal(rows[1].body, '멀티라인,\r\n"인용"');
  assert.equal(channelTitle(rows[1].channel), 'DM · 친구');
  assert.equal(messageUrl(rows[1]), 'https://discord.com/channels/@me/' + dm + '/' + dmId);
});

test('combines local date, keyword, channel, attachment and link filters', () => {
  const rows = readArchive(fixture());
  const filters = {
    query: 'EXAMPLE.ORG', channel, since: rows[0].time, until: rows[0].time + 1, attachments: true, links: true,
  };
  assert.deepEqual(filterMessages(rows, filters), [rows[0]]);
  assert.equal(filterMessages(rows, { ...filters, until: rows[0].time }).length, 0);
  assert.equal(filterMessages(rows, { ...filters, query: 'missing' }).length, 0);
  assert.equal(new Date(localDay('2026-01-02', 1)).getDate(), 3);
});

test('deduplicates message IDs and exports selected rows only', () => {
  const files = {
    ['messages/c' + dm + '/messages.csv']: 'ID,Contents\n' + dmId + ',백업 본문\n',
    ['messages/c' + dm + '/messages.json']: JSON.stringify([{ ID: dmId, Contents: '중복' }, { ID: id, Contents: '제외' }]),
    ['messages/c' + dm + '/channel.json']: '{"type":1}',
  };
  const rows = readArchive(zip(files));
  assert.equal(rows.length, 2);
  const backup = JSON.parse(makeBackup(rows.filter(row => row.id === dmId)));
  assert.equal(backup.length, 1);
  assert.equal(backup[0].contents, '백업 본문');
  assert.equal(backup[0].discord_url, 'https://discord.com/channels/@me/' + dm + '/' + dmId);
});

test('rejects unrelated and malformed packages', () => {
  assert.throws(() => readArchive(zip({ 'account/messages.json': '[]' })), /messages/);
  assert.throws(() => readArchive(zip({ ['messages/c' + channel + '/messages.json']: '{"bad' })), /JSON/);
  assert.throws(() => readArchive(new Uint8Array([1, 2, 3])), /ZIP/);
});
