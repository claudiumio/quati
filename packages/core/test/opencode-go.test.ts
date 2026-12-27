import { expect, test } from "bun:test"
import { OpencodeGo } from "../src/opencode-go"

test("só o OpenCode Go recebe o id de sessão no nome que ele exige", () => {
  expect(OpencodeGo.headers("https://opencode.ai/inference/go/openai/v1", "ses_1")).toEqual({ "x-opencode-session": "ses_1" })
  expect(OpencodeGo.headers("https://api.deepseek.com", "ses_1")).toEqual({})
  expect(OpencodeGo.headers("https://opencode.ai.exemplo.com/v1", "ses_1")).toEqual({})
  expect(OpencodeGo.headers(undefined, "ses_1")).toEqual({})
})
