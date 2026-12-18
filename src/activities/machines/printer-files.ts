import { cachedFileUrl, printerAccess, printerFtps } from '../../floor/printer-access';
import { deleteFile, uploadFile } from '../../lib/printer-ftps';
import { log } from '../../lib/logger';
import { hashFile, assetPath } from '../../lib/work-dir';
import { loadConfig } from '../../modules/config';
import { LOG_EVENTS } from '../../modules/constants';

/** Upload attempts, and the pause before the next one doubling from this. */
const ATTEMPTS = 3;
const FIRST_PAUSE_MS = 2_000;

export type Staged = { ok: true; url: string; name: string } | { ok: false; reason: string };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The order's file on the site's disk, from the URL its plan serves it under (`/<escalationId>/<name>`). */
function localFile(assetUrl: string): string {
  const [escalationId, name] = new URL(assetUrl).pathname.split('/').filter(Boolean);
  return assetPath(loadConfig().assets.workDir, escalationId ?? '', name ?? '');
}

/**
 * Put the print file on the printer's SD card, as `name`, for a print request
 * to name. The file must still match the hash the order declared. Each failed
 * upload is tried again, three in all.
 */
export async function stageOnPrinter(machineId: string, assetUrl: string, sha256: string, name: string): Promise<Staged> {
  // 1. The file on the site's disk is the file the order declared
  const path = localFile(assetUrl);
  const actual = await hashFile(path);
  if (actual.sha256 !== sha256) return { ok: false, reason: 'checksum-mismatch' };

  // 2. FTPS to the printer's cache, a few times over, unless the site copies no files
  if (!printerFtps()) {
    log(LOG_EVENTS.PRINTER_FILE_STAGED, { machineId, name, bytes: actual.size, attempt: 0, ftps: false });
    return { ok: true, url: cachedFileUrl(name), name };
  }
  const access = printerAccess(machineId);
  let reason = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const url = await uploadFile(access, path, name);
      log(LOG_EVENTS.PRINTER_FILE_STAGED, { machineId, name, bytes: actual.size, attempt });
      return { ok: true, url, name };
    } catch (err) {
      reason = err instanceof Error ? err.message : String(err);
      log(LOG_EVENTS.PRINTER_FILE_STAGE_FAILED, { machineId, name, attempt, reason });
      if (attempt < ATTEMPTS) await pause(FIRST_PAUSE_MS * 2 ** (attempt - 1));
    }
  }
  return { ok: false, reason };
}

/** Take a print file off the printer's card. A failure is logged; the next print uses a new name. */
export async function clearFromPrinter(machineId: string, name: string): Promise<boolean> {
  if (!printerFtps()) return true;
  try {
    await deleteFile(printerAccess(machineId), name);
    log(LOG_EVENTS.PRINTER_FILE_CLEARED, { machineId, name });
    return true;
  } catch (err) {
    log(LOG_EVENTS.PRINTER_FILE_CLEAR_FAILED, { machineId, name, reason: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
