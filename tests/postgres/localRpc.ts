import { spawnSync } from 'node:child_process';

import { Rejected, type Rpc } from '@/sync/protocol';

// Explicit opt-in for the standalone-auth.sql disposable cluster only.
// psql always connects to a private local socket. No HTTP or project credentials.
export function localRpc(socket: string, owner: string): Rpc {
  const database = process.env.RG_TEST_DB ?? 'postgres';
  if (!socket.startsWith('/') || socket.includes(',') || !/^\w+$/.test(database)) {
    throw new Error('Expected a private socket directory and local database name');
  }
  function execute(input: string) {
    const result = spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate',
      '-h', socket, '-p', '55477', '-d', database, '-U', 'postgres'],
    { input, encoding: 'utf8' });
    if (result.status) {
      const code = result.stderr?.match(/ERROR:\s+([A-Z0-9]{5})/)?.[1];
      if (code && /^(P0001|22|23)/.test(code)) throw new Rejected(code);
      throw new Error('Local PostgreSQL test failed ' + (code ?? result.error?.message ?? ''));
    }
    return result.stdout.trim();
  }
  const quote = (value: unknown) => "'" + JSON.stringify(value).replaceAll("'", "''") + "'";
  if (execute("select current_setting('listen_addresses') = '' and to_regclass('auth.sessions') is null;") !== 't') {
    throw new Error('Use a standalone disposable cluster');
  }
  execute(`insert into auth.users(id) values ('${owner}');`);
  return async (name, args) => {
    const sql = name === 'kitchen_pull'
      ? `public.kitchen_pull('${args.p_account}',${args.p_cursor})`
      : `public.kitchen_push('${args.p_account}','${args.p_id}','${args.p_command}',${quote(args.p_payload)},${quote(args.p_keys)})`;
    return JSON.parse(execute(`begin;
      set local role authenticated;
      set local request.jwt.claims = '{"sub":"${owner}","role":"authenticated"}';
      select ${sql};
      commit;`));
  };
}
