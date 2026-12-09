import { downloadFile, type CloudClient } from '../../lib/cloud-client';
import { assetPath, hashFile } from '../../lib/work-dir';
import type { SalesOrder, StagedItem } from '../../types/manufacturing';

export interface StageOptions {
  workDir: string;
  timeoutMs: number;
}

/** How the cloud names one item's file among the sales order's files: `T-8410-frame`. */
export const fileAlias = (orderId: string, as: string) => `${orderId}-${as}`;

async function alreadyStaged(path: string, sha256: string): Promise<boolean> {
  try {
    return (await hashFile(path)).sha256 === sha256;
  } catch {
    return false;
  }
}

/**
 * Bring every item's files to the site's disk and check each against the
 * checksum the sales order declares. A file already on disk and intact is
 * kept. Items share one directory, so each file is named after its order.
 */
export async function stageAssets(cloud: CloudClient, escalationId: string, order: SalesOrder, options: StageOptions): Promise<StagedItem[]> {
  // 1. Signed links for the row's files
  const files = await cloud.files(escalationId);

  // 2. Each item's declared assets, downloaded and verified
  const staged: StagedItem[] = [];
  for (const item of order.items) {
    const assets = [];
    for (const asset of item.assets) {
      const alias = fileAlias(item.orderId, asset.as);
      const file = files.find((candidate) => candidate.as === alias);
      if (!file) throw new Error(`order ${item.orderId}: the cloud lists no "${alias}" file`);
      const name = `${item.orderId}-${file.name}`;
      const path = assetPath(options.workDir, escalationId, name);
      if (!(await alreadyStaged(path, asset.sha256))) {
        if (!file.url) throw new Error(`order ${item.orderId}: no link for "${alias}": ${file.error ?? 'none given'}`);
        const arrived = await downloadFile(file.url, path, options.timeoutMs);
        if (arrived.sha256 !== asset.sha256) {
          throw new Error(`order ${item.orderId}: "${alias}" arrived as ${arrived.sha256}, the order declares ${asset.sha256}`);
        }
      }
      assets.push({ ...asset, name });
    }
    staged.push({ ...item, assets });
  }
  return staged;
}
