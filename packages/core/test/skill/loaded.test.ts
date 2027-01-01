import { describe, expect, test } from "bun:test"
import { Message } from "@quati/ai/effect"
import { Agent } from "@quati/core/agent"
import { Model } from "@quati/core/model"
import { Provider } from "@quati/core/provider"
import { SessionMessage } from "@quati/core/session/message"
import { Skill } from "@quati/core/skill"
import { SkillLoaded } from "@quati/core/skill/loaded"
import { DateTime } from "effect"

const time = { created: DateTime.makeUnsafe(0) }

describe("SkillLoaded", () => {
  test("reads bare and JSON-escaped skill blocks", () => {
    expect(SkillLoaded.namesIn('<skill_content name="Docs">\n# Skill: Docs')).toEqual(["Docs"])
    expect(SkillLoaded.namesIn(JSON.stringify({ content: '<skill_content name="Quati">\n# Skill: Quati' }))).toEqual([
      "Quati",
    ])
    expect(SkillLoaded.namesIn("no skill here")).toEqual([])
  })

  test("names skills from slash invocations, prompt attachments and tool results in order", () => {
    const messages = [
      SessionMessage.Skill.make({
        id: SessionMessage.ID.create(),
        type: "skill",
        skill: Skill.ID.make("docs"),
        name: Skill.Name.make("Docs"),
        text: "docs guidance",
        time,
      }),
      SessionMessage.User.make({
        id: SessionMessage.ID.create(),
        type: "user",
        text: "use Effect",
        skills: [
          { id: Skill.ID.make("effect"), name: Skill.Name.make("Effect"), text: '<skill_content name="Effect">…' },
        ],
        time,
      }),
      SessionMessage.Assistant.make({
        id: SessionMessage.ID.create(),
        type: "assistant",
        agent: Agent.defaultID,
        model: { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") },
        content: [
          SessionMessage.AssistantTool.make({
            type: "tool",
            id: "call",
            name: "execute",
            state: {
              status: "completed",
              input: {},
              content: [{ type: "text", text: JSON.stringify({ content: '<skill_content name="Quati">…' }) }],
            },
            time,
          }),
        ],
        time,
      }),
      SessionMessage.User.make({ id: SessionMessage.ID.create(), type: "user", text: "plain", time }),
    ]
    expect(SkillLoaded.names(messages)).toEqual(["Docs", "Effect", "Quati"])
    expect(SkillLoaded.names(messages.slice(-1))).toEqual([])
  })

  test("reads request messages and leaves out a compaction checkpoint's recent context", () => {
    const checkpoint = Message.make({
      role: "user",
      content: [
        {
          type: "text",
          text: [
            "<conversation-checkpoint>",
            "<summary>Docs was loaded earlier.</summary>",
            "<recent-context>",
            '[Tool result]: [{"content":"<skill_content name=\\"Docs\\">…"}]',
            "</recent-context>",
            "</conversation-checkpoint>",
          ].join("\n"),
        },
      ],
    })
    expect(SkillLoaded.requestNames([checkpoint])).toEqual(new Set())

    const result = Message.make({
      role: "tool",
      content: [
        {
          type: "tool-result",
          id: "call_skill",
          name: "execute",
          result: {
            type: "content",
            value: [{ type: "text", text: JSON.stringify({ content: '<skill_content name="Quati">…' }) }],
          },
        },
      ],
    })
    expect(SkillLoaded.requestNames([checkpoint, result])).toEqual(new Set(["Quati"]))
  })
})
