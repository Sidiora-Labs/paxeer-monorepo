import React, {
  FC,
  PropsWithChildren,
  createContext,
  useEffect,
  ReactNode,
  useState,
  useContext,
  ReactElement,
  useMemo,
  useCallback,
} from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cnBase, VariantProps } from "tailwind-variants";
import { cue } from "../feel";
import { Flex } from "../flex";
import { useDocumentDirection } from "../hooks";
import { usePaxeerNetworkTheme } from "../provider/paxeerNetworkThemeContext";
import { ScrollIndicator } from "../scrollIndicator";
import {
  TabsBase,
  TabsList,
  TabsContent,
  TabsTrigger,
  tabsVariants,
} from "./tabsBase";

type tabConfig = {
  title: ReactNode;
  icon?: ReactElement;
  testid?: string;
  value: string;
  triggerClassName?: string;
};

interface TabsContextState {
  registerTab: (tab: tabConfig) => void;
  unregisterTab: (value: string) => void;
  contentVisible: boolean;
  contentClassName?: string;
}

const TabsContext = createContext<TabsContextState>({} as TabsContextState);

function useResolvedTabsDir(
  propDir: React.ComponentProps<typeof TabsPrimitive.Root>["dir"],
): NonNullable<React.ComponentProps<typeof TabsPrimitive.Root>["dir"]> {
  const fromDocument = useDocumentDirection();
  return propDir ?? fromDocument;
}

type TabsProps<T = string> = {
  defaultValue?: T;
  value?: T;
  // onChange?: (value: T) => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  classNames?: {
    tabsListContainer?: string;
    tabsList?: string;
    tabsContent?: string;
    scrollIndicator?: string;
    trigger?: string;
  };
  contentVisible?: boolean;
  showScrollIndicator?: boolean;
} & TabsPrimitive.TabsProps &
  VariantProps<typeof tabsVariants>;

const Tabs: FC<TabsProps> = (props) => {
  const { getComponentTheme } = usePaxeerNetworkTheme();
  const {
    classNames,
    contentVisible = true,
    variant,
    showScrollIndicator,
    value,
    dir: dirProp,
    onValueChange,
    ...rest
  } = props;

  /** Tab bar layout + keyboard nav: honor explicit `dir` or fall back to the document (`html`). */
  const dir = useResolvedTabsDir(dirProp);

  const tabsOverrides = getComponentTheme("tabs", {
    variant: variant ?? "contained",
  });

  const tabsVariant = tabsOverrides.variant;

  const [tabList, setTabList] = useState<{ [key: string]: tabConfig }>({});

  const registerTab = useCallback((config: tabConfig) => {
    setTabList((prev) => {
      return { ...prev, [config.value]: config };
    });
  }, []);

  const unregisterTab = useCallback((value: string) => {
    setTabList((prev) => {
      const newTabList = { ...prev };
      delete newTabList[value];
      return newTabList;
    });
  }, []);

  const memoizedValue = useMemo<TabsContextState>(
    () => ({
      registerTab,
      unregisterTab,
      contentVisible,
      contentClassName: classNames?.tabsContent,
    }),
    [registerTab, unregisterTab, contentVisible, classNames?.tabsContent],
  );

  const renderTabsList = () => {
    const tabsList = (
      <TabsList
        variant={tabsVariant}
        size={rest.size}
        className={cnBase("oui-flex-1 oui-border-0", classNames?.tabsList)}
      >
        {Object.keys(tabList).map((key) => {
          const tab = tabList[key];
          return (
            <TabsTrigger
              key={key}
              value={tab.value}
              icon={tab.icon}
              variant={tabsVariant}
              size={rest.size}
              data-testid={tab.testid}
              className={cnBase(classNames?.trigger, tab.triggerClassName)}
            >
              {tab.title}
            </TabsTrigger>
          );
        })}
      </TabsList>
    );

    if (showScrollIndicator) {
      return (
        <ScrollIndicator className={classNames?.scrollIndicator}>
          {tabsList}
        </ScrollIndicator>
      );
    }

    return tabsList;
  };

  return (
    <TabsContext.Provider value={memoizedValue}>
      <TabsBase
        value={value}
        {...rest}
        // called only when a person picks another tab (a `value` set by code or
        // the route never calls it); the cue follows the tabs' own handler, and
        // held tabs with no handler (nothing changes) stay silent
        onValueChange={(next) => {
          onValueChange?.(next);
          if (onValueChange || value === undefined) cue("select");
        }}
        dir={dir}
      >
        <Flex
          justify="between"
          itemAlign="center"
          width="100%"
          className={cnBase(
            tabsVariant !== "contained" && "oui-border-b oui-border-b-line",
            classNames?.tabsListContainer,
          )}
        >
          {props.leading}
          {renderTabsList()}
          {props.trailing}
        </Flex>
        {props.children}
      </TabsBase>
    </TabsContext.Provider>
  );
};

Tabs.displayName = "Tabs";

export interface TabPanelProps {
  value: any;
  title: string | React.ReactNode;
  icon?: React.ReactElement;
  testid?: string;
  className?: string;
  classNames?: {
    content?: string;
    trigger?: string;
  };
  style?: React.CSSProperties;
}

const TabPanel: FC<PropsWithChildren<TabPanelProps>> = (props) => {
  const { title, value, icon, style, testid, children, className, classNames } =
    props;

  const { registerTab, unregisterTab, contentVisible, contentClassName } =
    useContext(TabsContext);
  const triggerClassName = classNames?.trigger;

  useEffect(() => {
    registerTab({
      title,
      value,
      icon,
      testid,
      triggerClassName,
    });
  }, [registerTab, icon, testid, title, value, triggerClassName]);

  useEffect(() => () => unregisterTab(value), [unregisterTab, value]);

  return contentVisible ? (
    <TabsContent
      value={value}
      className={cnBase(contentClassName, className)}
      style={style}
    >
      {children}
    </TabsContent>
  ) : null;
};

if (process.env.NODE_ENV !== "production") {
  TabPanel.displayName = "TabPanel";
}

export { Tabs, TabPanel };
