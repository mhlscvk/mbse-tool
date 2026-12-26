/** MCP resources of Payanda: the modeling guide and the shared PayandaCore library. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PAYANDA_CORE_SYSML } from '@systemodel/shared-types';
import { payandaGuide } from './guide-source.js';

export function registerPayandaResources(server: McpServer) {
  server.resource(
    'payanda-guide',
    'sysml://reference/payanda',
    { description: 'Modeling for Payanda plm: @PayandaItem, part numbers, the shared PayandaCore library' },
    async () => ({ contents: [{ uri: 'sysml://reference/payanda', mimeType: 'text/markdown', text: payandaGuide() }] }),
  );
  server.resource(
    'payanda-core',
    'sysml://library/PayandaCore',
    { description: 'PayandaCore SysML v2 library (shared by every project; import it, do not copy it)' },
    async () => ({ contents: [{ uri: 'sysml://library/PayandaCore', mimeType: 'text/plain', text: PAYANDA_CORE_SYSML }] }),
  );
}
