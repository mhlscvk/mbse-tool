// PM2 ecosystem config — ensures correct cwd so dotenv finds .env files.
// Usage: pm2 start ecosystem.config.cjs
// See: https://pm2.keymetrics.io/docs/usage/application-declaration/
module.exports = {
  apps: [
    {
      name: 'api',
      script: 'dist/index.js',
      cwd: './packages/api-server',
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'lsp',
      script: 'dist/index.js',
      cwd: './packages/lsp-server',
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'diagram',
      script: 'dist/index.js',
      cwd: './packages/diagram-service',
      env: {
        NODE_ENV: 'production',
        // Slice 2d.1: state-machine new renderer enabled globally after a
        // clean self-dogfood (counter state-machine.new=6, 0 fallback).
        FF_STATE_MACHINE_NEW_RENDERER: 'true',
      },
    },
    {
      // SysML v2 API: OMG SysML v2 Pilot (unmodified, pinned 0.63.1) behind a
      // loopback-only wrapper. Needs Java 21 and `bash scripts/fetch-pilot.sh`.
      // Reads INTERNAL_API_TOKEN from ../api-server/.env.
      name: 'sysml-pilot',
      script: 'scripts/start.sh',
      interpreter: 'bash',
      cwd: './packages/sysml-pilot',
      max_memory_restart: '1200M',
      env: {
        PILOT_PORT: '3004',
        PILOT_JAVA_OPTS: '-Xms128m -Xmx768m',
      },
    },
  ],
};
