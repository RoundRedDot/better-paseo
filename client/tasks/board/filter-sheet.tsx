import { SHEET_EDGE, sheetButtonStyle, sheetFooterStyle } from "../../ui/tokens/sheet";
import { radiusV2 } from "../../components/theme-tokens";
import { useHomeDirectory } from "../../state/home-directory";
import { shortenHome } from "../../paths/format-path";
import { TextUpdateDot } from "../../ui/text-update-dot";
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, LayoutAnimation, Platform, Pressable, View, type LayoutChangeEvent, type ScrollView as NativeScrollView } from "react-native";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useHosts, type PluginHostSummary } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { LANE_WIDTHS, type LaneWidth } from "../../../shared/tasks-settings";
import { TaskText as Text, HOST_FONT as F, HOST_LINE, useTasksFontScale, taskControlHeight } from "../typography";
import { BrandMark, ProjectIcon, TagMark, taskTokens } from "../cards";
import { Segments, WindowSegments } from "./board-parts";
import { HAIRLINE } from "./board-style";
import { SwitchTrack } from "../../ui/switch-track";
import { useSwitchSpace } from "../../ui/use-switch-space";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { easing } from "../../ui/tokens/motion";
import { FILTER_ICONS, clearedParams, emptyGroupsIcon, searchWorkspaceGroups, shownFilterOptions, toggleProject, type FilterOption, type FilterOptions } from "./filter-options";
import { matchesSearch, searchWords } from "./search";
import { iconlessProjects, useRequestProjectIcons } from "./project-icons";
import { detailScrollProps } from "../cards/detail-scrollbar";
import { useLaneScrollbar } from "./lane-scrollbar";
import { resolveBoardParams, toggleItem } from "./params";
import { SORT_GROUPS, SORT_ICONS, sortDirectionIcon, sortDirections } from "./board-menus";
import { sameSort, type BoardSort, type SortKey } from "./sort";
import { sortOrderLabel } from "./strings";
import type { BoardController } from "./use-board";
import { tasksSettingsOpener } from "./enabled";
import { SETTINGS_STRINGS } from "../../i18n/settings-page-strings";
import { useTasksLanguage } from "../i18n";
import { HoverControl } from "../hover-control";
import { DEFAULT_LOCAL_LABEL } from "../data/multi-host";

/**
 * The phone's filters (prototype 04 sheet), drawn inside the host's bottom
 * sheet as a bounded body (`Modal.Content scrollable={false}`): the options
 * scroll, Reset and "Show N tasks" stay pinned under them. The short
 * filters follow the desktop order (Agent, Labels, Project, Workspace); workspaces sit under a search field. With `board.showEmptyGroups` off, only the options with a
 * card on the board, including done and archived, or that are picked, are listed.
 */
export function FilterSheetBody(props: {
  board: BoardController;
  theme: PluginTheme;
  options: FilterOptions;
  onDone(): void;
  updateAvailable?: boolean;
  /** Phones keep the subtasks switch in their toolbar. */
  hideSubtasksToggle?: boolean;
  /** Use pill-shaped agent and label options on phones. */
  phone?: boolean;
  /** Tablets keep layout and sorting in the view menu. */
  tablet?: boolean;
  /** Phones and tablets keep the empty-groups switch here instead of the toolbar. */
  showEmptyGroupsToggle?: boolean;
  /** Tablet toolbars keep the archived-lane control in this panel. */
  showArchivedToggle?: boolean;
  /** The lane width, on a tablet's narrow board (its lanes scroll); a phone shows one lane and has none. */
  laneWidth?: { value: LaneWidth; onChange(width: LaneWidth): void };
  /**
   * Opened from the header's sort pill: the sort comes first. (Scrolling
   * there does not hold: the host's sheet opens half high and keeps its
   * scroller at the top until it is dragged up.)
   */
  focus?: "sort";
}) {
  const { board, theme, options } = props;
  useLaneScrollbar(theme);
  // Phones line the sections up with the host sheet's title; row highlights bleed ROW_BLEED past it.
  const inset = props.phone ? SHEET_EDGE : 16;
  const sortFirst = props.focus === "sort";
  const colors = theme.colors;
  const strings = board.strings;
  const openSettings = tasksSettingsOpener();
  const updateLabel = SETTINGS_STRINGS[useTasksLanguage()].versionBadge;
  const { setParams, defaults } = board;
  const resolved = resolveBoardParams(board.params, defaults);
  const shown = shownFilterOptions(options, board.showEmptyGroups);
  useRequestProjectIcons(iconlessProjects(shown.workspaceGroups), board.tasks.requestProjectIcon);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [workspacesOpen, setWorkspacesOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectQuery, setProjectQuery] = useState("");
  const [projectSearching, setProjectSearching] = useState(false);
  const scrollRef = useRef<NativeScrollView>(null);
  // Where the workspaces start in the scroll: read only when the search field
  // takes focus. A ref, not state: it changes on every frame while a group
  // folds, and a render per frame of the whole sheet drops the fold's frames.
  const workspacesY = useRef(0);
  const projectsY = useRef(0);
  // The scroller's height.
  const [viewport, setViewport] = useState(0);
  // Hosts come live from the app; until one is listed, the board's own host stands in.
  const hosts = useHosts();
  const hostRows: readonly PluginHostSummary[] = hosts.length
    ? hosts
    : [{ serverId: board.hostId, label: DEFAULT_LOCAL_LABEL, status: "online" }];
  const hostCounts = new Map<string, number>();
  for (const lane of Object.values(board.tasks.lanes)) {
    for (const card of lane.cards) {
      if (!card.hostId) continue;
      hostCounts.set(card.hostId, (hostCounts.get(card.hostId) ?? 0) + 1);
    }
  }
  // As the other options: hidden with no card on the board, unless it is picked and can be dropped.
  const shownHosts = board.showEmptyGroups
    ? hostRows
    : hostRows.filter((host) => (hostCounts.get(host.serverId) ?? 0) > 0 || board.params.hostIds.includes(host.serverId));
  const groups = searchWorkspaceGroups(shown.workspaceGroups, query);
  const home = useHomeDirectory();
  const projects = shown.projects.filter((project) => matchesSearch([project.label, project.group.projectPath, project.group.projectPath ? shortenHome(project.group.projectPath, home) : null], searchWords(projectQuery)));
  // While searching, the workspaces fill the scroller at least, so their field
  // can stay at its top above the keyboard however few rows match.
  const holdTop = searching || query.trim() !== "";
  const range = (
    <CollapsibleGroup title={strings.doneRange} icon="Clock" theme={theme} testID="filter-sheet-range" initiallyOpen={Boolean(props.phone || props.tablet || props.laneWidth)}>
      <WindowSegments value={resolved.doneWindow} onChange={(doneWindow) => setParams((p) => ({ ...p, doneWindow }))} theme={theme} strings={strings} large stretch />
    </CollapsibleGroup>
  );
  const sort = (
    <View testID="filter-sheet-sort">
      <CollapsibleGroup title={strings.sort} icon="ArrowDownWideNarrow" theme={theme} testID="filter-sheet-sort-group" first={sortFirst} initiallyOpen={sortFirst}>
        <SortDrillDown board={board} theme={theme} />
      </CollapsibleGroup>
    </View>
  );
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView
        ref={scrollRef}
        {...detailScrollProps("inset")}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        stickyHeaderIndices={[1, 3, 5]}
        onLayout={(event: LayoutChangeEvent) => setViewport(event.nativeEvent.layout.height)}
        testID="filter-sheet-scroll"
      >
        <View onLayout={(event: LayoutChangeEvent) => (projectsY.current = event.nativeEvent.layout.height)} style={{ paddingHorizontal: inset, paddingTop: sortFirst ? 0 : 4 }}>
          {sortFirst ? <View style={{ paddingBottom: 8 }}>{sort}</View> : null}
          {props.hideSubtasksToggle ? null : (
            <ToggleRow
              icon={resolved.filters.hideSubtasks ? "List" : "Network"}
              testID="filter-sheet-subtasks"
              label={strings.showSubtasks}
              hint={strings.showSubtasksHint}
              on={!resolved.filters.hideSubtasks}
              theme={theme}
              onPress={() => setParams((p) => ({ ...p, hideSubtasks: !(p.hideSubtasks ?? defaults.hideSubtasks) }))}
            />
          )}
          {props.showArchivedToggle ? (
            <ToggleRow
              icon="Archive"
              label={strings.archivedLane.row}
              hint={strings.archivedLane.hint}
              on={board.showArchived}
              theme={theme}
              onPress={() => board.setShowArchived(!board.showArchived)}
              testID="filter-sheet-archived"
            />
          ) : null}
          {props.showEmptyGroupsToggle ? (
            <ToggleRow
              icon={emptyGroupsIcon(board.showEmptyGroups)}
              label={strings.emptyGroups.sheetLabel(board.showEmptyGroups)}
              hint={strings.emptyGroups.hint(board.showEmptyGroups)}
              on={board.showEmptyGroups}
              theme={theme}
              onPress={() => board.setShowEmptyGroups(!board.showEmptyGroups)}
              testID="filter-sheet-empty-groups"
            />
          ) : null}
          {props.phone || props.tablet ? range : null}
          {props.laneWidth ? (
            <>
              <SectionTitle text={strings.laneWidth.title} icon="Columns3" theme={theme} />
              <Segments
                items={LANE_WIDTHS}
                label={(width) => strings.laneWidth.names[width]}
                value={props.laneWidth.value}
                onChange={props.laneWidth.onChange}
                theme={theme}
                large
                stretch
                testID="filter-sheet-lane-width"
              />
            </>
          ) : null}
          {!props.phone && !props.tablet && props.laneWidth ? range : null}
          <CollapsibleGroup title={strings.agent} icon="Bot" theme={theme} testID="filter-sheet-agents">
            {shown.agents.length === 0 ? <Muted text={strings.noOptions} theme={theme} /> : null}
            <ChipWrap>
              {shown.agents.map((agent) => (
                <Chip
                  key={agent.id}
                  option={agent}
                  theme={theme}
                  pill={props.phone}
                  leading={<BrandMark provider={agent.id} size={16} tokens={taskTokens(theme)} />}
                  hideCount
                  onPress={() => setParams((p) => ({ ...p, providers: toggleItem(p.providers, agent.id) }))}
                />
              ))}
            </ChipWrap>
          </CollapsibleGroup>
          <CollapsibleGroup title={strings.filterHost} icon={FILTER_ICONS.host} theme={theme} testID="filter-sheet-hosts">
            <ChipWrap>
              <Chip
                option={{ id: "all-hosts", label: strings.allHosts, count: 0, on: board.params.hostIds.length === 0 }}
                theme={theme}
                pill={props.phone}
                hideCount
                onPress={() => setParams((p) => ({ ...p, hostIds: [] }))}
              />
              {shownHosts.map((host) => (
                <Chip
                  key={host.serverId}
                  option={{ id: host.serverId, label: host.label, count: hostCounts.get(host.serverId) ?? 0, on: board.params.hostIds.includes(host.serverId) }}
                  theme={theme}
                  pill={props.phone}
                  leading={<HostStatusDot status={host.status} theme={theme} />}
                  onPress={() => setParams((p) => ({ ...p, hostIds: toggleItem(p.hostIds, host.serverId) }))}
                />
              ))}
            </ChipWrap>
          </CollapsibleGroup>
          <CollapsibleGroup title={strings.labels} icon="Tag" theme={theme} testID="filter-sheet-labels">
            {shown.labels.length === 0 ? <Muted text={strings.noOptions} theme={theme} /> : null}
            <ChipWrap>
              {shown.labels.map((label) => (
                <Chip
                  key={label.id}
                  option={label}
                  theme={theme}
                  pill={props.phone}
                  leading={<TagMark size={14} color={label.color ?? colors.foregroundMuted} hole={label.on ? taskTokens(theme).accentSoft : colors.surface0} />}
                  onPress={() => setParams((p) => ({ ...p, labels: toggleItem(p.labels, label.id) }))}

                />
              ))}
            </ChipWrap>
          </CollapsibleGroup>
        </View>
        <View testID="filter-sheet-project-header" style={{ paddingHorizontal: inset, backgroundColor: props.phone ? colors.surface0 : colors.surface1 }}>
          <CollapsibleTitle text={strings.project} icon="FolderKanban" theme={theme} open={projectsOpen} onPress={() => { setProjectSearching(false); setProjectsOpen((value) => !value); }} testID="filter-sheet-projects-toggle" />
          {projectsOpen && shown.projects.length === 0 ? <Muted text={strings.noOptions} theme={theme} /> : null}
          {projectsOpen && shown.projects.length > 0 ? <SheetSearch value={projectQuery} onChange={setProjectQuery} placeholder={strings.sheetSearch} clear={strings.menuSearch.clear} theme={theme} onFocus={() => { setProjectSearching(true); setTimeout(() => scrollRef.current?.scrollTo({ y: projectsY.current, animated: true }), 0); }} onBlur={() => setProjectSearching(false)} /> : null}
        </View>
        <View testID="filter-sheet-projects" style={{ paddingHorizontal: inset, paddingBottom: projectsOpen ? 8 : 0, ...(projectsOpen && (projectSearching || projectQuery.trim() !== "") && viewport > 0 ? { minHeight: viewport } : null) }}>
          {projectsOpen && shown.projects.length > 0 && projects.length === 0 ? <Muted text={strings.menuSearch.empty} theme={theme} /> : null}
          {projectsOpen ? <ChipWrap>{projects.map((project) => <Chip key={project.id} option={project} theme={theme} leading={<ProjectIcon location={project.group} size={16} hostId={board.hostId} />} onPress={() => setParams((p) => toggleProject(p, project))} />)}</ChipWrap> : null}
        </View>
        <View testID="filter-sheet-workspace-header" onLayout={(event: LayoutChangeEvent) => (workspacesY.current = event.nativeEvent.layout.y)} style={{ paddingHorizontal: inset, backgroundColor: props.phone ? colors.surface0 : colors.surface1 }}>
          <CollapsibleTitle text={strings.workspace} icon="FolderGit2" theme={theme} open={workspacesOpen} onPress={() => { setSearching(false); setWorkspacesOpen((value) => !value); }} testID="filter-sheet-workspaces-toggle" />
          {workspacesOpen && shown.workspaceGroups.length === 0 ? <Muted text={strings.noOptions} theme={theme} /> : null}
          {workspacesOpen && shown.workspaceGroups.length > 0 ? (
            <SheetSearch
              value={query}
              onChange={setQuery}
              placeholder={strings.sheetSearch}
              clear={strings.menuSearch.clear}
              theme={theme}
              // The keyboard covers the sheet's lower half, where the workspaces sit: bring the field to the top.
              onFocus={() => {
                setSearching(true);
                setTimeout(() => scrollRef.current?.scrollTo({ y: workspacesY.current, animated: true }), 0);
              }}
              onBlur={() => setSearching(false)}
            />
          ) : null}
        </View>
        <View testID="filter-sheet-workspaces" style={{ paddingHorizontal: inset, paddingBottom: workspacesOpen ? 8 : 0, ...(workspacesOpen && holdTop && viewport > 0 ? { minHeight: viewport } : null) }}>
          {workspacesOpen && shown.workspaceGroups.length > 0 && groups.length === 0 ? <Muted text={strings.menuSearch.empty} theme={theme} /> : null}
          {workspacesOpen ? groups.map((group, index) => (
            <View key={group.projectId || "missing"}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: index === 0 ? 0 : 10, paddingBottom: 6 }}>
                {group.projectId ? <ProjectIcon location={group} size={16} hostId={board.hostId} /> : null}
                <Text style={{ fontSize: F.sm, color: colors.foreground }}>{group.projectName}</Text>
              </View>
              <ChipWrap>
                {group.items.map((item) => (
                  <Chip
                    key={item.id}
                    option={item}
                    theme={theme}
                    onPress={() => setParams((p) => ({ ...p, workspaceIds: toggleItem(p.workspaceIds, item.id) }))}
                  />
                ))}
              </ChipWrap>
            </View>
          )) : null}
        </View>
        {/* End the workspace sticky header before the following groups. */}
        <View />
        <View style={{ paddingHorizontal: inset, paddingBottom: 8 }}>
          {!props.phone && !props.tablet && !props.laneWidth ? range : null}
          {sortFirst || props.tablet ? null : sort}
        </View>
      </ScrollView>
      <View testID="filter-sheet-footer" style={[sheetFooterStyle(colors.surface2), { paddingHorizontal: inset }]}>
        <HoverControl base={colors.surface2} foreground={colors.foreground} rest={colors.surface2}
          accessibilityRole="button"
          onPress={() => setParams(clearedParams)}
          testID="filter-sheet-reset"
          style={{ ...sheetButtonStyle({ grow: false, accent: colors.accent, surface2: colors.surface2 }), height: 44 }}
        >
          <Text style={{ fontSize: F.base, fontWeight: "500", color: colors.foreground }}>{strings.reset}</Text>
        </HoverControl>
        <HoverControl base={colors.accent} foreground={colors.foreground} rest={colors.accent}
          accessibilityRole="button"
          onPress={props.onDone}
          style={{ ...sheetButtonStyle({ primary: true, accent: colors.accent, surface2: colors.surface2 }), height: 44 }}
        >
          <Text style={{ fontSize: F.base, fontWeight: "600", color: colors.accentForeground, fontVariant: ["tabular-nums"] }}>{strings.show(board.total)}</Text>
        </HoverControl>
        {openSettings ? (
          <HoverControl base={colors.surface2} foreground={colors.foreground} rest={colors.surface2}
            accessibilityRole="button"
            accessibilityLabel={props.updateAvailable ? `${strings.openSettings}, ${updateLabel}` : strings.openSettings}
            onPress={() => { props.onDone(); openSettings(); }}
            testID="filter-sheet-settings"
            style={{ ...sheetButtonStyle({ grow: false, accent: colors.accent, surface2: colors.surface2 }), height: 44 }}
          >
            <View>
              <Text testID="filter-sheet-settings-label" style={{ fontSize: F.base, fontWeight: "500", color: colors.foreground }}>{strings.settings}</Text>
              {props.updateAvailable ? <TextUpdateDot testID="filter-sheet-settings-update-dot" /> : null}
            </View>
          </HoverControl>
        ) : null}
      </View>
    </View>
  );
}

/** The workspaces' search: the board's own search field, a pill with a search glyph and an X while it holds text. */
function SheetSearch(props: { value: string; onChange(text: string): void; placeholder: string; clear: string; theme: PluginTheme; onFocus(): void; onBlur(): void }) {
  const colors = props.theme.colors;
  const scale = useTasksFontScale();
  return (
    <View
      testID="filter-sheet-search"
      style={{ minHeight: 36, marginBottom: 10, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, borderWidth: HAIRLINE, borderColor: colors.border, borderRadius: 18 }}
    >
      <Icon name="Search" size={15} color={colors.foregroundMuted} />
      <TextInput
        value={props.value}
        onChangeText={props.onChange}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
        placeholder={props.placeholder}
        placeholderTextColor={colors.foregroundMuted}
        accessibilityLabel={props.placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        style={{
          flex: 1,
          minWidth: 0,
          padding: 0,
          fontSize: Math.round(F.base * scale),
          color: colors.foreground,
          // The pill is the field's frame: no focus ring inside it.
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null),
        }}
      />
      {props.value ? (
        <HoverControl base={colors.surface0} foreground={colors.foreground} accessibilityRole="button" accessibilityLabel={props.clear} testID="filter-sheet-search-clear" hitSlop={10} onPress={() => props.onChange("")}>
          <Icon name="X" size={15} color={colors.foregroundMuted} />
        </HoverControl>
      ) : null}
    </View>
  );
}

/** How far a row's hover and press fill reaches past the content edge, padded back so the text stays put. */
const ROW_BLEED = 8;
/** Full-width rows light up as the shared rounded rectangle (`radiusV2.block`), not an edge-to-edge band. */
const ROW_HIGHLIGHT = { marginHorizontal: -ROW_BLEED, paddingHorizontal: ROW_BLEED, borderRadius: radiusV2.block } as const;

function SectionTitle({ text, icon, theme }: { text: string; icon: string; theme: PluginTheme }) {
  return (
    <View style={{ paddingTop: 16, paddingBottom: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Icon name={icon} size={16} color={theme.colors.foregroundMuted} />
      <Text style={{ fontSize: F.sm, fontWeight: "500", color: theme.colors.foregroundMuted }}>{text}</Text>
    </View>
  );
}

/**
 * A titled group that folds. It holds its own open state, so a fold renders
 * the group alone: the sheet's other rows, often dozens of workspaces, stay
 * as they are.
 */
function CollapsibleGroup({ title, icon, theme, testID, first, initiallyOpen = false, children }: { title: string; icon: string; theme: PluginTheme; testID: string; first?: boolean; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  const reduced = useReducedMotion();
  const toggle = () => {
    if (!reduced) prepareFold(!open);
    setOpen(!open);
  };
  return (
    <>
      <CollapsibleTitle text={title} icon={icon} theme={theme} open={open} onPress={toggle} testID={`${testID}-toggle`} first={first} />
      <CollapsibleContent open={open} testID={`${testID}-content`}>
        {children}
      </CollapsibleContent>
    </>
  );
}

const FOLD_OPEN_MS = 180;
const FOLD_CLOSE_MS = 140;

/**
 * Native folds run as a Fabric layout transaction configured in the press,
 * before the state update: the sheet's rows below slide on the UI thread and
 * JS writes no height per frame (a JS-driven height relaid the whole sheet
 * every frame and stalled whenever the board behind it was busy).
 */
function prepareFold(opening: boolean): void {
  if (Platform.OS === "web") return;
  LayoutAnimation.configureNext({ duration: opening ? FOLD_OPEN_MS : FOLD_CLOSE_MS, update: { type: "easeOut" } });
}

function CollapsibleContent(props: { open: boolean; children: ReactNode; testID: string }) {
  return Platform.OS === "web" ? <WebCollapsibleContent {...props} /> : <NativeCollapsibleContent {...props} />;
}

/** The content stays mounted; the layout transaction resizes the clip and a native-driver fade covers the content. */
function NativeCollapsibleContent({ open, children, testID }: { open: boolean; children: ReactNode; testID: string }) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      opacity.setValue(open ? 1 : 0);
      return;
    }
    const animation = Animated.timing(opacity, { toValue: open ? 1 : 0, duration: open ? FOLD_OPEN_MS : FOLD_CLOSE_MS, easing: easing.out, useNativeDriver: true, isInteraction: false });
    animation.start();
    return () => animation.stop();
  }, [open, opacity, reduced]);
  return (
    <Animated.View
      testID={testID}
      collapsable={false}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      style={{ overflow: "hidden", marginHorizontal: -ROW_BLEED, height: open ? undefined : 0, opacity }}
    >
      {/* The clip widens by the bleed so a row's highlight inside it is not cut. */}
      <View style={{ paddingHorizontal: ROW_BLEED }}>{children}</View>
    </Animated.View>
  );
}

function WebCollapsibleContent({ open, children, testID }: { open: boolean; children: ReactNode; testID: string }) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (reduced) {
      progress.setValue(open ? 1 : 0);
      return;
    }
    const animation = Animated.timing(progress, { toValue: open ? 1 : 0, duration: open ? FOLD_OPEN_MS : FOLD_CLOSE_MS, easing: easing.out, useNativeDriver: false, isInteraction: false });
    animation.start();
    return () => animation.stop();
  }, [open, progress, reduced]);
  return (
    <Animated.View
      testID={testID}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      aria-hidden={!open || undefined}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      style={{ overflow: "hidden", marginHorizontal: -ROW_BLEED, height: height === null ? (open ? undefined : 0) : progress.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }}
    >
      <View onLayout={(event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height)} style={height === null ? { paddingHorizontal: ROW_BLEED } : { position: "absolute", top: 0, left: 0, right: 0, paddingHorizontal: ROW_BLEED }}>
        {children}
      </View>
    </Animated.View>
  );
}

function CollapsibleTitle(props: { text: string; icon: string; theme: PluginTheme; open: boolean; onPress(): void; testID: string; first?: boolean }) {
  return (
    <HoverControl base={props.theme.colors.surface0} foreground={props.theme.colors.foreground} accessibilityRole="button" accessibilityLabel={props.text} accessibilityState={{ expanded: props.open }} onPress={props.onPress} testID={props.testID} style={{ ...ROW_HIGHLIGHT, marginTop: props.first ? 0 : 8, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Icon name={props.icon} size={16} color={props.theme.colors.foregroundMuted} />
      <Text style={{ flex: 1, fontSize: F.sm, fontWeight: "500", color: props.theme.colors.foregroundMuted }}>{props.text}</Text>
      <Icon name={props.open ? "ChevronUp" : "ChevronDown"} size={16} color={props.theme.colors.foregroundMuted} />
    </HoverControl>
  );
}

/** A host's reachability as a dot before its name: green online, muted otherwise. */
function HostStatusDot(props: { status: PluginHostSummary["status"]; theme: PluginTheme }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: props.status === "online" ? props.theme.colors.statusSuccess : props.theme.colors.foregroundMuted,
      }}
    />
  );
}

function Muted({ text, theme }: { text: string; theme: PluginTheme }) {
  return <Text style={{ paddingVertical: 6, fontSize: F.sm, color: theme.colors.foregroundMuted }}>{text}</Text>;
}

function ChipWrap({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

function Chip(props: { option: FilterOption; theme: PluginTheme; onPress(): void; leading?: ReactNode; hideCount?: boolean; pill?: boolean }) {
  const colors = props.theme.colors;
  const scale = useTasksFontScale();
  const on = props.option.on;
  return (
    <HoverControl base={on ? taskTokens(props.theme).accentSoft : colors.surface0} foreground={colors.foreground} rest={on ? taskTokens(props.theme).accentSoft : "transparent"}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={props.onPress}
      style={{
        height: taskControlHeight(32, scale),
        maxWidth: "100%",
        paddingLeft: props.leading ? 8 : 12,
        paddingRight: 12,
        borderWidth: HAIRLINE,
        borderColor: on ? colors.accent : colors.border,
        borderRadius: props.pill ? taskControlHeight(32, scale) / 2 : 4,
        backgroundColor: on ? taskTokens(props.theme).accentSoft : "transparent",
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
      }}
    >
      {props.leading}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: F.base, color: on ? taskTokens(props.theme).accentText : colors.foreground }}>
        {props.option.label}
      </Text>
      {props.hideCount ? null : (
        <Text style={{ fontSize: F.sm, color: colors.foregroundMuted, fontVariant: ["tabular-nums"] }}>{props.option.count}</Text>
      )}
    </HoverControl>
  );
}

/** A filter that is on or off: the whole row is the switch, drawn as the settings page's at its end. */
function ToggleRow(props: { icon: string; label: string; hint?: string; on: boolean; theme: PluginTheme; onPress(): void; testID?: string }) {
  const colors = props.theme.colors;
  const spaceKeys = useSwitchSpace(props.onPress);
  return (
    <HoverControl base={colors.surface0} foreground={colors.foreground}
      accessibilityRole="switch"
      accessibilityLabel={props.label}
      aria-checked={props.on}
      accessibilityState={{ checked: props.on }}
      onPress={props.onPress}
      {...spaceKeys}
      testID={props.testID}
      style={{ ...ROW_HIGHLIGHT, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8 }}
    >
      <Icon name={props.icon} size={18} color={colors.foregroundMuted} />
      <View style={{ flex: 1, paddingVertical: 6 }}>
        <Text style={{ fontSize: F.base, color: colors.foreground }}>{props.label}</Text>
        {props.hint ? <Text style={{ fontSize: F.sm, lineHeight: HOST_LINE.sm, color: colors.foregroundMuted }}>{props.hint}</Text> : null}
      </View>
      <SwitchTrack value={props.on} colors={colors} />
    </HoverControl>
  );
}

/**
 * The phone's sort: no hover, so the menu's two levels become a drill-down.
 * The fields, grouped as on desktop, each with its active direction; a tap
 * opens that field's two directions under a back row.
 */
function SortDrillDown({ board, theme }: { board: BoardController; theme: PluginTheme }) {
  const [field, setField] = useState<SortKey | null>(null);
  // The directions keep the fields' height, so drilling in or out does not
  // shorten the sheet's content and make its scroll position jump.
  const [fieldsHeight, setFieldsHeight] = useState(0);
  const colors = theme.colors;
  const strings = board.strings;
  const current = board.params.sort;
  const choose = (sort: BoardSort | null) => {
    board.setParams((p) => ({ ...p, sort }));
    setField(null);
  };
  const rule = <View style={{ height: HAIRLINE, marginVertical: 4, backgroundColor: colors.border }} />;
  if (field) {
    return (
      <View testID="sort-directions" style={{ minHeight: fieldsHeight }}>
        <SortRow icon="ChevronLeft" label={strings.back} hint={strings.sortKeys[field]} theme={theme} onPress={() => setField(null)} />
        {rule}
        {sortDirections(field).map((direction) => {
          const sort: BoardSort = { key: field, direction };
          return (
            <SortRow
              key={direction}
              icon={sortDirectionIcon(field, direction)}
              label={sortOrderLabel(sort, strings)}
              checked={sameSort(sort, current)}
              theme={theme}
              onPress={() => choose(sort)}
            />
          );
        })}
      </View>
    );
  }
  return (
    <View testID="sort-fields" onLayout={(event) => setFieldsHeight(event.nativeEvent.layout.height)}>
      <SortRow icon={SORT_ICONS.default} label={strings.sortDefault} checked={current === null} theme={theme} onPress={() => choose(null)} />
      {SORT_GROUPS.map((keys) => (
        <View key={keys.join()}>
          {rule}
          {keys.map((key) => (
            <SortRow
              key={key}
              icon={SORT_ICONS[key]}
              label={strings.sortKeys[key]}
              hint={current?.key === key ? sortOrderLabel(current, strings) : undefined}
              drills
              theme={theme}
              onPress={() => setField(key)}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function SortRow(props: { icon: string; label: string; hint?: string; checked?: boolean; drills?: boolean; theme: PluginTheme; onPress(): void }) {
  const colors = props.theme.colors;
  return (
    <HoverControl base={colors.surface0} foreground={colors.foreground}
      accessibilityRole="menuitem"
      accessibilityState={{ checked: props.checked }}
      onPress={props.onPress}
      style={{ ...ROW_HIGHLIGHT, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
    >
      <Icon name={props.icon} size={18} color={colors.foregroundMuted} />
      <Text style={{ flex: 1, fontSize: F.base, color: colors.foreground }}>{props.label}</Text>
      {props.hint ? <Text style={{ fontSize: F.base, color: colors.foregroundMuted }}>{props.hint}</Text> : null}
      {props.checked ? <Icon name="Check" size={18} color={colors.accent} /> : null}
      {props.drills ? <Icon name="ChevronRight" size={16} color={colors.foregroundMuted} /> : null}
    </HoverControl>
  );
}
