import { readArchive } from './archive.mjs';

self.onmessage = async ({ data: file }) => {
  try {
    self.postMessage({ messages: readArchive(new Uint8Array(await file.arrayBuffer())) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'ZIP을 읽을 수 없습니다.' });
  }
};
