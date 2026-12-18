import type { FC } from "react";
import { AvatarBase, avatarVariants } from "../avatar/avatar";
import type { VariantProps } from "tailwind-variants";

export type WalletIconProps = {
  name: string;
} & Pick<VariantProps<typeof avatarVariants>, "size">;

export const WalletIcon: FC<WalletIconProps> = ({ name, size }) => (
  <AvatarBase size={size}>
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      role="img"
      aria-label={name || "Wallet"}
    >
      <path d="M19 7V4H5a2 2 0 0 0 0 4h16v12H5a2 2 0 0 1-2-2V6" />
      <path d="M21 12h-5a2 2 0 0 0 0 4h5" />
    </svg>
  </AvatarBase>
);
