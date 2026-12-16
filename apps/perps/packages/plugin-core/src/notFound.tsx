import { FC } from "react";

export const NotFound: FC<{ position: string }> = (props) => {
  const { position } = props;
  return (
    <div style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "4px",
        padding: "16px",
        color: "rgb(var(--oui-color-base-foreground) / 0.36)",
        fontSize: "var(--oui-font-size-xs, 0.75rem)",
        lineHeight: "var(--oui-line-height-xs, 1rem)",
        textAlign: "center",
      }}>
      <strong>{`[${position}] `}</strong>
      <span>Not found!</span>
    </div>
  );
};
