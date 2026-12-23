function Icon(props: { path: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={props.path}
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export const ConfigIcon = () => (
  <Icon path="M2.5 5h6M12 5h1.5M2.5 11H4M7.5 11h6M10.2 6.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM5.8 12.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z" />
);

export const BookIcon = () => (
  <Icon path="M8 4c-1.5-1.2-3.5-1.2-5.5-1v9.5c2-.2 4-.2 5.5 1 1.5-1.2 3.5-1.2 5.5-1V3c-2-.2-4-.2-5.5 1zM8 4v9.5" />
);

export const FileIcon = () => <Icon path="M4 2.5h5l3 3v8H4zM9 2.5v3h3" />;

export const LinkIcon = () => (
  <Icon path="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.7 2.7 0 0 1 3.8 3.8L10.8 8.3M9 11.5l-1.2 1.2A2.7 2.7 0 0 1 4 8.9l1.2-1.2" />
);

export const FolderIcon = () => (
  <Icon path="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
);

export const KeyIcon = () => <Icon path="M9.5 8.5a3 3 0 1 0-2-2L3 11v2h2v-1.5h1.5V10z" />;

export const CheckIcon = () => <Icon path="M3.5 8.5l3 3 6-7" />;

export const PlusIcon = () => <Icon path="M8 3.5v9M3.5 8h9" />;

export const MoreIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
  </svg>
);

export const CrossIcon = () => <Icon path="M4.5 4.5l7 7m0-7l-7 7" />;

export const BoltIcon = () => <Icon path="M9 2L3.5 9H8l-1 5 5.5-7H8z" />;

export const PromptIcon = () => <Icon path="M3 4.5L6 8l-3 3.5M8 12h5" />;

export const BoxIcon = () => <Icon path="M8 2l5.5 3v6L8 14l-5.5-3V5zM2.5 5L8 8l5.5-3M8 8v6" />;

export const PersonIcon = () => (
  <Icon path="M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c.4-2.4 2.3-3.7 5-3.7s4.6 1.3 5 3.7" />
);

export const ShieldIcon = () => <Icon path="M8 2l5 2v3.8c0 3-2 5.2-5 6.2-3-1-5-3.2-5-6.2V4z" />;
export const SearchIcon = () => <Icon path="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3l3.2 3.2" />;
export const EyeIcon = () => (
  <Icon path="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
);
export const PlugIcon = () => <Icon path="M6 2.5V6M10 2.5V6M4 6h8v1.5a4 4 0 0 1-8 0zM8 11.5V14" />;
export const HookIcon = () => <Icon path="M10.5 2.5v6.7a3.3 3.3 0 1 1-6.6 0V7.5l2 2M9 2.5h3" />;
