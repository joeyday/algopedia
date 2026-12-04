// @ts-check
import { defineConfig, envField } from 'astro/config'
import node from '@astrojs/node'

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // The dev toolbar gets cut off in mobile Safari, and we test on phones over the tailnet.
  devToolbar: { enabled: false },
  env: {
    schema: {
      DATABASE_URL: envField.string({ context: 'server', access: 'secret' }),
      IP_HASH_KEY: envField.string({ context: 'server', access: 'secret' }),
      // Global kill switch for all editing (see "Abuse controls" in docs/design-spec.md).
      EDITING_DISABLED: envField.boolean({ context: 'server', access: 'secret', default: false }),
      // How many proxies in front of the app append to X-Forwarded-For. 0 = use the socket address.
      TRUSTED_PROXY_HOPS: envField.number({ context: 'server', access: 'secret', default: 0 }),
      // Which deployment this is. scripts/deploy.sh sets dev or prod; the image defaults to prod.
      DEPLOY_ENV: envField.enum({ context: 'server', access: 'secret', values: ['local', 'dev', 'prod'], default: 'local' })
    }
  }
})
