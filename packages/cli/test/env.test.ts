import { expect, test } from "bun:test"
import { Env } from "../src/env"

test("session environment omits server credentials", () => {
  const previousPassword = process.env.QUATI_PASSWORD
  const previousLegacyPassword = process.env.QUATI_SERVER_PASSWORD
  const previousValue = process.env.QUATI_SESSION_ENV_TEST
  process.env.QUATI_PASSWORD = "password"
  process.env.QUATI_SERVER_PASSWORD = "legacy"
  process.env.QUATI_SESSION_ENV_TEST = "included"

  const environment = Env.session()

  if (previousPassword === undefined) delete process.env.QUATI_PASSWORD
  else process.env.QUATI_PASSWORD = previousPassword
  if (previousLegacyPassword === undefined) delete process.env.QUATI_SERVER_PASSWORD
  else process.env.QUATI_SERVER_PASSWORD = previousLegacyPassword
  if (previousValue === undefined) delete process.env.QUATI_SESSION_ENV_TEST
  else process.env.QUATI_SESSION_ENV_TEST = previousValue

  expect(environment.QUATI_PASSWORD).toBeUndefined()
  expect(environment.QUATI_SERVER_PASSWORD).toBeUndefined()
  expect(environment.QUATI_SESSION_ENV_TEST).toBe("included")
})
