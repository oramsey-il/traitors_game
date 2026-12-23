import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@traitors/engine', '@traitors/shared', '@traitors/db', '@traitors/server'],
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  poweredByHeader: false,
};

export default config;
