<script lang="ts">
  // Scans a QR code with the camera using the browser's BarcodeDetector (no external library,
  // nothing leaves the device). Only shown when the browser supports it.
  import Button from "@paopass/ui/components/Button.svelte";
  import { t } from "../lib/i18n.svelte.ts";

  let { onresult, oncancel }: { onresult: (text: string) => void; oncancel: () => void } = $props();
  let video: HTMLVideoElement;
  let error = $state("");

  $effect(() => {
    let stream: MediaStream | undefined;
    let stop = false;
    void (async () => {
      try {
        const Detector = (
          window as unknown as {
            BarcodeDetector: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
          }
        ).BarcodeDetector;
        const detector = new Detector({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        video.srcObject = stream;
        await video.play();
        while (!stop) {
          const codes = await detector.detect(video).catch(() => []);
          const hit = codes.find((c) => c.rawValue.toUpperCase().startsWith("PPS1-"));
          if (hit) {
            onresult(hit.rawValue);
            break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        error = t("The camera isn't available. Paste the code instead.");
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  });
</script>

<div class="scan stack-sm">
  <video bind:this={video} playsinline muted></video>
  {#if error}<p class="error-text" role="alert">{error}</p>{:else}<p class="muted small">
      {t("Point the camera at the QR code shown on your other device.")}
    </p>{/if}
  <Button variant="ghost" onclick={oncancel}>{t("Cancel")}</Button>
</div>

<style>
  video {
    width: 100%;
    max-height: 16rem;
    border-radius: var(--radius);
    background: #000;
    object-fit: cover;
  }
</style>
