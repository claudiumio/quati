import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261229062157_worktree_managed",
  statements: [`ALTER TABLE \`worktree\` ADD \`managed\` integer DEFAULT false NOT NULL;`],
}

export default migration
