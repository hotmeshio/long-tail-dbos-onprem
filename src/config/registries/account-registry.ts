import { api } from '@hotmeshio/long-tail';

import type { AccountRegistry, ListedAccount } from '../../services/retire-stale';

const OK = 200;
const MISSING = 404;
const PAGE = 100;
const BOT = 'bot';

interface UserRow {
  id: string;
  external_id?: string | null;
  account_type?: string;
  roles?: Array<{ role: string }>;
}

/** The site's accounts as Long Tail holds them. */
export const accountRegistry: AccountRegistry = {
  listAccounts: async () => {
    const accounts: ListedAccount[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const listed = await api.users.listUsers({ limit: PAGE, offset });
      if (listed.status !== OK) throw new Error(`list accounts: ${listed.error ?? listed.status}`);
      const { users } = listed.data as { users: UserRow[] };
      for (const user of users) {
        if (!user.external_id) continue;
        accounts.push({
          id: user.id,
          externalId: user.external_id,
          bot: user.account_type === BOT,
          roles: (user.roles ?? []).map((entry) => entry.role),
        });
      }
      if (users.length < PAGE) return accounts;
    }
  },
  removeAccount: async (account) => {
    const removed = account.bot
      ? await api.botAccounts.deleteBot({ id: account.id })
      : await api.users.deleteUser({ id: account.id });
    if (removed.status === OK || removed.status === MISSING) return;
    throw new Error(`remove account ${account.externalId}: ${removed.error ?? removed.status}`);
  },
  leaveRole: async (account, role) => {
    const left = await api.users.removeUserRole({ id: account.id, role });
    if (left.status === OK || left.status === MISSING) return;
    throw new Error(`release ${account.externalId} from ${role}: ${left.error ?? left.status}`);
  },
};
