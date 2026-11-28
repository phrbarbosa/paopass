<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import { confirmAction } from "@paopass/ui";
  import Badge from "@paopass/ui/components/Badge.svelte";
  import Button from "@paopass/ui/components/Button.svelte";
  import IconButton from "@paopass/ui/components/IconButton.svelte";
  import SecretField from "@paopass/ui/components/SecretField.svelte";
  import Section from "@paopass/ui/components/Section.svelte";
  import Select from "@paopass/ui/components/Select.svelte";
  import Skeleton from "@paopass/ui/components/Skeleton.svelte";
  import TextField from "@paopass/ui/components/TextField.svelte";
  import QrCode from "../components/QrCode.svelte";
  import { app } from "../lib/app.svelte.ts";
  import { copy } from "../lib/clipboard.ts";
  import { friendlyError, run } from "../lib/errors.ts";
  import { fmtDate, fmtRelative, t } from "../lib/i18n.svelte.ts";

  type SendRow = { id: string; maxViews: number; views: number; expiresAt: number; hasPassword: number };
  // Titles are encrypted inside the Send; we only know the ones created in this tab.
  const titles = new SvelteMap<string, string>();
  const s = $derived(app.session!);
  let title = $state("");
  let text = $state("");
  let password = $state("");
  let hours = $state("24");
  let maxViews = $state("1");
  let busy = $state(false);
  let link = $state("");
  let list = $state<SendRow[] | null>(null);
  let error = $state("");

  async function load() {
    try {
      list = (await s.listSends()).sends;
    } catch (e) {
      error = friendlyError(e);
      list = [];
    }
  }
  void load();

  async function create(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    const l = await run(() =>
      s.createSend({
        text,
        title: title || undefined,
        password: password || undefined,
        maxViews: Number(maxViews),
        expiresInHours: Number(hours),
        origin: location.origin,
      }),
    );
    busy = false;
    if (!l) return;
    link = l;
    titles.set(l.split("#")[1]!.split(".")[0]!, title);
    text = title = password = "";
    await load();
  }
  async function remove(r: SendRow) {
    if (
      !(await confirmAction({
        title: t("Delete this link now?"),
        message: t("Whoever has it won't be able to open it anymore."),
        confirmLabel: t("Delete link"),
        danger: true,
      }))
    )
      return;
    await run(() => s.deleteSend(r.id), t("Link deleted"));
    await load();
  }
</script>

<div class="page">
  <div class="page-head">
    <h1 tabindex="-1">{t("Secure send")}</h1>
    <p>{t("send.explain")}</p>
  </div>

  {#if link}
    <Section title={t("Your link is ready")} icon="check-circle" description={t("send.linkNote")}>
      <div class="ready">
        <div class="grow stack-sm">
          <p class="secret-code link" data-testid="send-link">{link}</p>
          <div class="row">
            <Button variant="primary" icon="copy" onclick={() => copy(link, t("Link"))}>{t("Copy link")}</Button>
            <Button variant="ghost" onclick={() => (link = "")}>{t("Create another")}</Button>
          </div>
        </div>
        <QrCode value={link} label={t("QR code of the link")} size={140} />
      </div>
    </Section>
  {:else}
    <Section title={t("New link")} icon="send">
      <form class="stack" onsubmit={create}>
        <TextField label={t("Title (optional)")} bind:value={title} maxlength={100} placeholder={t("e.g. Guest Wi-Fi")} />
        <TextField label={t("What do you want to share?")} multiline rows={5} bind:value={text} required maxlength={20000} />
        <div class="opts">
          <Select
            label={t("Expires after")}
            bind:value={hours}
            options={[
              { value: "1", label: t("1 hour") },
              { value: "24", label: t("1 day") },
              { value: "168", label: t("7 days") },
              { value: "720", label: t("30 days") },
            ]}
          />
          <Select
            label={t("Can be opened")}
            bind:value={maxViews}
            options={[
              { value: "1", label: t("Once") },
              { value: "3", label: t("3 times") },
              { value: "10", label: t("10 times") },
            ]}
          />
        </div>
        <SecretField
          label={t("Password (optional)")}
          bind:value={password}
          autocomplete="new-password"
          hint={t("Send it through a different channel than the link.")}
        />
        <div><Button variant="primary" type="submit" icon="link" loading={busy}>{t("Create link")}</Button></div>
      </form>
    </Section>
  {/if}

  <Section title={t("Active links")}>
    {#if list === null}
      <Skeleton />
    {:else if error}
      <p class="error-text" role="alert">{error}</p>
    {:else if !list.length}
      <p class="muted small">{t("No active links.")}</p>
    {:else}
      <ul class="list-plain rows">
        {#each list as r (r.id)}
          <li class="row-item">
            <div class="grow">
              <div class="row">
                <strong class="truncate">{titles.get(r.id) || t("Link {id}", { id: r.id.slice(0, 6) })}</strong>
                {#if r.hasPassword}<Badge>{t("Password")}</Badge>{/if}
              </div>
              <p class="muted xsmall">
                {t("Opened {views} of {max}", { views: r.views, max: r.maxViews })} ·
                <span title={fmtDate(r.expiresAt)}>{t("expires {when}", { when: fmtRelative(r.expiresAt) })}</span>
              </p>
            </div>
            <IconButton icon="trash" label={t("Delete link")} onclick={() => remove(r)} />
          </li>
        {/each}
      </ul>
    {/if}
  </Section>
</div>

<style>
  .opts {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }
  .ready {
    display: flex;
    gap: var(--sp-4);
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .link {
    font-size: var(--fs-sm);
    word-break: break-all;
  }
</style>
