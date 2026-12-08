import * as React from "react";
import { Fragment, useMemo } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { cnBase, VariantProps } from "tailwind-variants";
import { cn } from "..";
import { tv } from "../utils/tv";
import { convertValueToPercentage, getThumbInBoundsOffset } from "./utils";

const sliderVariants = tv({
  slots: {
    root: "oui-relative oui-flex oui-w-full oui-touch-none oui-select-none oui-items-center",
    // 16 circle in the side colour with a 2px ring in the page colour.
    thumb: [
      "oui-block",
      "oui-size-4",
      "oui-rounded-full",
      "oui-ring-2",
      "oui-ring-base-10",
      "oui-bg-primary",
      "oui-group",
      "oui-cursor-pointer",
      "oui-transition-shadow",
      "focus-visible:oui-outline-none",
      "focus-visible:oui-ring-4",
      "data-[disabled]:oui-pointer-events-none",
      "data-[disabled]:oui-hidden",
    ],
    // Hit area as tall as the thumb; the visible bar is drawn by trackInner.
    track: "oui-relative oui-h-4 oui-w-full oui-grow",
    // 4 tall pill on base-5, centred in the track.
    trackInner:
      "oui-absolute oui-start-0 oui-end-0 oui-top-1.5 oui-h-1 oui-rounded-full oui-pointer-events-none oui-bg-base-5",
    range:
      "oui-absolute oui-top-1.5 oui-h-1 oui-rounded-full oui-bg-primary data-[disabled]:oui-bg-base-2",
    // 8 circle centred on the bar, ringed in the page colour like the thumb.
    mark: "oui-absolute oui-top-1 oui-size-2 oui-rounded-full oui-ring-2 oui-ring-base-10 oui-bg-base-3 oui-pointer-events-none -oui-translate-x-1/2",
    tips: [
      "oui-absolute",
      "oui-hidden",
      "oui-rounded-sm",
      "oui-w-9",
      "oui-h-5",
      "-oui-translate-x-2.5",
      "-oui-top-8",
      "oui-font-semibold",
      "oui-text-center",
      "oui-text-2xs",
      "group-focus:oui-inline-block",
      "after:oui-block",
      "after:oui-absolute",
      "after:-oui-bottom-2",
      "after:oui-w-0",
      "after:oui-h-0",
      "after:oui-border-4",
      "after:oui-left-1/2",
      "after:-oui-translate-x-1/2",
      "after:oui-border-solid",
      "after:oui-border-transparent",
    ],
  },
  variants: {
    color: {
      primary: {
        thumb: "oui-bg-primary focus-visible:oui-ring-primary/20",
        range: "oui-bg-primary",
        tips: "oui-bg-primary oui-text-primary-contrast after:oui-border-t-primary",
      },
      primaryLight: {
        thumb: "oui-bg-primary-light focus-visible:oui-ring-primary-light/20",
        range: "oui-bg-primary-light",
        tips: "oui-bg-primary-light oui-text-primary-contrast after:oui-border-t-primary-light",
      },
      buy: {
        thumb: "oui-bg-trade-profit focus-visible:oui-ring-trade-profit/20",
        range: "oui-bg-trade-profit",
        tips: [
          "oui-bg-trade-profit oui-text-trade-profit-contrast after:oui-border-t-trade-profit",
        ],
      },
      sell: {
        thumb: "oui-bg-trade-loss focus-visible:oui-ring-trade-loss/20",
        range: "oui-bg-trade-loss",
        tips: [
          "oui-bg-trade-loss oui-text-trade-loss-contrast after:oui-border-t-trade-loss",
        ],
      },
    },
  },
});

export type SliderMarks = { value: number; label: string }[];

type SliderProps = React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> &
  VariantProps<typeof sliderVariants> & {
    // showMarks?: boolean;
    marks?: SliderMarks;
    markCount?: number;
    markLabelVisible?: boolean;
    showTip?: boolean;
    tipFormatter?: (
      value: number,
      min: number,
      max: number,
      percent: number,
    ) => string | React.ReactNode;
    classNames?: {
      root?: string;
      thumb?: string;
      track?: string;
      range?: string;
      trackInner?: string;
    };
  };

const BaseSlider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  SliderProps
>((oriProps, ref) => {
  const {
    className,
    color,
    marks,
    markCount,
    classNames,
    markLabelVisible,
    showTip,
    onValueChange,
    value: __propsValue,
    ...props
  } = oriProps;
  const { track, range, thumb, root, trackInner, mark, tips } = sliderVariants({
    color,
  });

  const [innerValue, setInvalue] = React.useState(__propsValue);

  React.useEffect(() => {
    setInvalue((prev) => {
      if (!prev) {
        return __propsValue;
      }
      if (__propsValue?.some((v, i) => v !== prev[i])) {
        return __propsValue;
      }
      return prev;
    });
  }, [__propsValue]);

  const innerMasks = useMemo<SliderMarks>(() => {
    if (Array.isArray(marks) && marks.length > 0) {
      return marks;
    }

    const _max = props.max ?? 100;
    const _min = props.min ?? 0;

    if (typeof markCount !== "undefined") {
      const marks: SliderMarks = [];

      // calculate the range from min to max
      const range = _max - _min;
      const piece = range / markCount;

      for (let i = 0; i <= markCount; i++) {
        const value = _min + i * piece;
        marks.push({
          value,
          label: `${value}`,
        });
      }

      return marks;
    }

    return [];
  }, [marks, markCount, props.max, props.min]);

  const onValueChangeInner = (value: number[]) => {
    setInvalue(value);

    onValueChange?.(value);
  };

  return (
    <SliderPrimitive.Root
      ref={ref}
      className={root({ className })}
      value={onValueChange ? __propsValue : innerValue}
      onValueChange={onValueChange ? onValueChange : onValueChangeInner}
      {...props}
    >
      <SliderPrimitive.Track
        className={track({ className: classNames?.track })}
      >
        <div className={trackInner({ className: classNames?.trackInner })} />
        <SliderPrimitive.Range
          className={range({ className: classNames?.range })}
        />
      </SliderPrimitive.Track>
      {Array.isArray(innerMasks) && innerMasks.length > 0 && (
        <Marks
          value={innerValue}
          color={color}
          marks={innerMasks}
          isInnerMask={!Array.isArray(marks) || marks.length === 0}
          min={props.min}
          max={props.max}
          markLabelVisible={markLabelVisible}
          disabled={props.disabled}
          className={mark()}
          step={props.step}
        />
      )}
      <SliderPrimitive.Thumb
        className={thumb({
          className: cn(classNames?.thumb, "oui-slider-thumb"),
        })}
      >
        {showTip && (
          <SliderTip
            value={innerValue}
            className={tips({ color })}
            max={props.max ?? 100}
            min={0}
            tipFormatter={props.tipFormatter}
          />
        )}
      </SliderPrimitive.Thumb>
    </SliderPrimitive.Root>
  );
});

BaseSlider.displayName = SliderPrimitive.Root.displayName;

export type SliderMarksProps = {
  value?: number[];
  marks?: SliderMarks;
  color?: "primary" | "buy" | "sell" | "primaryLight";
  // width: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  markLabelVisible?: boolean;
  isInnerMask?: boolean;
  className?: string;
  step?: number;
};

const Marks: React.FC<SliderMarksProps> = (props) => {
  const {
    marks,
    value,
    isInnerMask,
    markLabelVisible,
    className,
    color = "primary",
  } = props;
  const _value = useMemo(() => value?.[0] ?? 0, [value]);
  const selIndex = useMemo(() => {
    if (typeof props.step === "undefined") {
      return undefined;
    }
    return Math.floor(_value / props.step);
  }, [_value, props.step]);

  const colorCls = useMemo(() => {
    switch (color) {
      case "primary":
        return "!oui-bg-primary";
      case "buy":
        return "!oui-bg-trade-profit";
      case "sell":
        return "!oui-bg-trade-loss";
      case "primaryLight":
        return "!oui-bg-primary-light";
    }
  }, [color]);

  const textCls = useMemo(() => {
    switch (color) {
      case "primary":
        return "oui-text-primary";
      case "buy":
        return "oui-text-trade-profit";
      case "sell":
        return "oui-text-trade-loss";
      case "primaryLight":
        return "oui-text-primary-light";
    }
  }, [color]);

  return (
    <>
      {marks?.map((mark, index) => {
        const percent = convertValueToPercentage(
          mark.value,
          props.min ?? 1,
          props.max ?? marks.length - 1,
        );
        // const percent = convertValueToPercentage(index, 0, marks.length - 1);
        // const percent = ((100 - 2 * 6) / (marks.length - 1)) * index;
        const thumbInBoundsOffset = getThumbInBoundsOffset(6, percent, 1);
        const __value = isInnerMask ? mark.value : index;
        // console.log("_ value", isInnerMask, _value, selIndex, mark, __value, percent);

        const active =
          (isInnerMask ? _value >= __value : _value >= mark.value) &&
          _value >= 0 &&
          !props.disabled;

        const classNames = active ? colorCls : "";

        return (
          <Fragment key={index}>
            {/* Only draw mark dots when label is not empty (for external marks) or always draw (for internal marks) */}
            {(!isInnerMask ? mark.label : true) && (
              <span
                className={cnBase(className, classNames)}
                style={{
                  left: `calc(${percent}% + ${getThumbInBoundsOffset(16, percent, 1)}px)`,
                }}
              />
            )}
            {!props.disabled && markLabelVisible && mark.label && (
              <span
                data-testid={`oui-testid-slider-mark-label-${mark.label}`}
                key={index}
                className={cn(
                  "oui-absolute oui-top-5 oui-text-xs oui-text-base-contrast-54 oui-cursor-pointer -oui-translate-x-1/2",
                  selIndex === index && textCls,
                )}
                style={{
                  left: `calc(${percent}% + ${getThumbInBoundsOffset(16, percent, 1)}px)`,
                }}
              >
                {mark.label}
              </span>
            )}
          </Fragment>
        );
      })}
    </>
  );
};

export interface SliderTipProps {
  value?: number[];
  className?: string;
  min: number;
  max: number;
  tipFormatter?: (
    value: number,
    min: number,
    max: number,
    percent: number,
  ) => string | React.ReactNode;
}

export const SliderTip: React.FC<SliderTipProps> = (props) => {
  const { className, min, max } = props;
  const value = props.value?.[0] ?? 0;
  const percent = convertValueToPercentage(value, min, max);
  return (
    <span
      className={className}
      style={{ lineHeight: "var(--oui-line-height-sm, 1.25rem)" }}
    >
      {props.tipFormatter?.(value, min, max, percent) ??
        `${percent.toFixed()}%`}
    </span>
  );
};

const SingleSlider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  Omit<SliderProps, "value" | "onValueChange" | "onValueCommit"> & {
    value: number;
    onValueChange?: (value: number) => void;
    onValueCommit?: (value: number) => void;
  }
>((props, ref) => {
  const _value = useMemo(() => [props.value], [props.value]);

  return (
    <BaseSlider
      {...props}
      value={_value}
      ref={ref}
      onValueChange={
        typeof props.onValueChange === "function"
          ? (values: number[]) => {
              props.onValueChange!(values[0]);
            }
          : undefined
      }
      onValueCommit={
        typeof props.onValueCommit === "function"
          ? (values: number[]) => {
              props.onValueCommit!(values[0]);
            }
          : undefined
      }
    />
  );
});

SingleSlider.displayName = "SingleSlider";

type SliderType = typeof BaseSlider & {
  single: typeof SingleSlider;
};

const Slider = BaseSlider as SliderType;

Slider.single = SingleSlider;

export { Slider };
