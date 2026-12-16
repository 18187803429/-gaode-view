<script setup lang="ts">
withDefaults(
  defineProps<{
    rotation?: number
    size?: number
    interactive?: boolean
  }>(),
  {
    rotation: 0,
    size: 46,
    interactive: false,
  },
)

const emit = defineEmits<{
  reset: []
}>()
</script>

<template>
  <button
    type="button"
    class="compass-dial"
    :class="{ 'is-interactive': interactive }"
    :style="{ width: `${size}px`, height: `${size}px` }"
    :aria-label="interactive ? '指南针，点击回正朝北' : '指南针'"
    @click.stop="interactive && emit('reset')"
  >
    <svg viewBox="0 0 64 64" class="compass-svg" :style="{ transform: `rotate(${-rotation}deg)` }">
      <defs>
        <radialGradient id="dialFace" cx="50%" cy="45%" r="55%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="82%" stop-color="#f1f5f9" />
          <stop offset="100%" stop-color="#cbd5e1" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#dialFace)" />
      <circle cx="32" cy="32" r="24" fill="none" stroke="#94a3b8" stroke-width="1" stroke-dasharray="1.8 4.48" />
      <!-- Major compass ticks -->
      <g stroke="#475569" stroke-width="1.8" stroke-linecap="round">
        <line x1="32" y1="6.5" x2="32" y2="11.5" />
        <line x1="32" y1="52.5" x2="32" y2="57.5" />
        <line x1="6.5" y1="32" x2="11.5" y2="32" />
        <line x1="52.5" y1="32" x2="57.5" y2="32" />
      </g>
      <!-- North red needle -->
      <polygon points="32,12 36.8,32 32,29.5 27.2,32" fill="#ef4444" />
      <!-- South blue needle -->
      <polygon points="32,52 36.8,32 32,34.5 27.2,32" fill="#2563eb" />
      <circle cx="32" cy="32" r="3.4" fill="#ffffff" stroke="#334155" stroke-width="1.4" />
    </svg>
  </button>
</template>

<style scoped>
.compass-dial {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.22);
  cursor: default;
  transition: transform 0.2s ease;
}

.compass-dial.is-interactive {
  cursor: pointer;
}

.compass-dial.is-interactive:active {
  transform: scale(0.92);
}

.compass-svg {
  width: 100%;
  height: 100%;
  transition: transform 0.12s linear;
}
</style>
