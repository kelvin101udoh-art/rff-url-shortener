const {
  createOnUpdateTrigger,
  dropOnUpdateTrigger,
} = require("../util/db-util");

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  if (!(await knex.schema.hasTable("short_urls"))) {
    await knex.schema.createTable("short_urls", (t) => {
      t.uuid("id", { primaryKey: true }).defaultTo(knex.fn.uuid());
      t.string("slug", 32).notNullable().unique().index();
      t.text("original_url").notNullable();
      t.text("destination_url").notNullable();
      t.string("utm_source", 255).nullable();
      t.string("utm_medium", 255).nullable();
      t.string("utm_campaign", 255).nullable();
      t.string("utm_term", 255).nullable();
      t.string("utm_content", 255).nullable();
      t.timestamp("expires_at", { useTz: true }).nullable().index();
      t.integer("clicks").notNullable().defaultTo(0);
      t.timestamp("last_clicked_at", { useTz: true }).nullable();
      t.timestamps(true, true, true);
    });

    await createOnUpdateTrigger(knex, "short_urls");
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  if (await knex.schema.hasTable("short_urls")) {
    await knex.schema.dropTable("short_urls");
    await dropOnUpdateTrigger(knex, "short_urls");
  }
};
