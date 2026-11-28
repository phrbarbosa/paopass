<script lang="ts">
  // QR code rendered as real SVG nodes from the module matrix (never via raw markup: nothing from the
  // payload can ever become markup).
  import { encode } from "uqr";

  let { value, label, size = 180 }: { value: string; label: string; size?: number } = $props();
  const qr = $derived(encode(value, { ecc: "M", border: 2 }));
  const path = $derived.by(() => {
    let d = "";
    qr.data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
    return d;
  });
</script>

<svg role="img" aria-label={label} width={size} height={size} viewBox="0 0 {qr.size} {qr.size}" shape-rendering="crispEdges" class="qr">
  <rect width={qr.size} height={qr.size} fill="#fff" />
  <path d={path} fill="#000" />
</svg>

<style>
  .qr {
    border-radius: 8px;
    display: block;
  }
</style>
