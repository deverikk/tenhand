export const AppMark = (props: { class?: string }) => (
  <svg class={props.class} viewBox="0 0 256 256" aria-hidden="true">
    <rect width="256" height="256" rx="60" fill="#1D1D1F" />
    <rect x="2" y="2" width="252" height="252" rx="58" fill="none" stroke="rgb(255 255 255 / 0.12)" stroke-width="4" />
    <g transform="translate(128 130) scale(0.8) translate(-128 -130)">
      <path d="M56 36 H200 A32 32 0 0 1 200 100 H160 L96 36 V100 H56 A32 32 0 0 1 56 36 Z" fill="#C8A97A" />
      <path d="M96 36 L160 100 V192 A32 32 0 0 1 96 192 Z" fill="#F5F5F7" />
    </g>
  </svg>
);
