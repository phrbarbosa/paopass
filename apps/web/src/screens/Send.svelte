<script lang="ts">
  import CopyField from "../components/CopyField.svelte";
  import { app, toast } from "../lib/app.svelte.ts";
  import { fmtDate, t } from "../lib/i18n.ts";

  const s = $derived(app.session!);
  let title = $state("");
  let text = $state("");
  let password = $state("");
  let hours = $state(24);
  let maxViews = $state(1);
  let busy = $state(false);
  let link = $state("");
  let list = $state<{ id: string; maxViews: number; views: number; expiresAt: number; hasPassword: number }[]>([]);

  async function load() {
    list = (await s.listSends()).sends;
  }
  load().catch(() => {});

  async function create(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    try {
      link = await s.createSend({
        text,
        title: title || undefined,
        password: password || undefined,
        maxViews,
        expiresInHours: hours,
        origin: location.origin,
      });
      text = title = password = "";
      await load();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      busy = false;
    }
  }
</script>

<h1>Send</h1>
<p class="muted">{t("send.explain")}</p>
<form class="card stack" onsubmit={create}>
  <label class="field"><span>{t("Title")}</span><input bind:value={title} maxlength="100" /></label>
  <label class="field"><span>{t("Text")}</span><textarea required bind:value={text} maxlength="20000"></textarea></label>
  <div class="row wrap">
    <label class="field">
      <span>{t("Expires in")}</span>
      <select bind:value={hours}>
        <option value={1}>1 h</option><option value={24}>1 d</option><option value={168}>7 d</option><option value={720}>30 d</option>
      </select>
    </label>
    <label class="field">
      <span>{t("Max views")}</span>
      <select bind:value={maxViews}><option value={1}>1</option><option value={3}>3</option><option value={10}>10</option></select>
    </label>
    <label class="field" style="flex:1 1 12rem">
      <span>{t("Password (optional)")}</span><input type="password" autocomplete="new-password" bind:value={password} />
    </label>
  </div>
  <button class="primary" disabled={busy}>{busy ? t("Working…") : t("Create link")}</button>
  {#if link}
    <div class="row"><CopyField value={link} mono /></div>
    <p class="muted small">{t("send.linkNote")}</p>
  {/if}
</form>

{#if list.length}
  <div class="card" style="margin-top:1rem">
    <table class="table small">
      <tbody>
        {#each list as x (x.id)}
          <tr>
            <td class="mono">
              {x.id.slice(0, 8)}… {#if x.hasPassword}🔒{/if}
            </td>
            <td>{x.views}/{x.maxViews} · {t("expires")} {fmtDate(x.expiresAt)}</td>
            <td style="text-align:right">
              <button
                class="danger small"
                onclick={async () => {
                  await s.deleteSend(x.id);
                  await load();
                }}
              >
                {t("Delete")}
              </button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
