export async function up(knex) {
  await knex.schema.alterTable("short_urls", (table) => {
    table.text("webhook_url").nullable();
    table.text("webhook_secret").nullable();
  });
}

export async function down(knex) {
  await knex.schema.alterTable("short_urls", (table) => {
    table.dropColumn("webhook_url");
    table.dropColumn("webhook_secret");
  });
}
