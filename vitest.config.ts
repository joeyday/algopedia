import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  // .scratch/ holds local research files, including other projects' tests.
  test: { exclude: [...configDefaults.exclude, '.scratch/**'] }
})
