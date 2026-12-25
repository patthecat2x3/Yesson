import {
  type SelectOption,
  type SystemTemplateCatalogItem,
  type SystemTemplateId,
  type TasksDatabaseConfig,
  createDefaultStatusConfig,
  createUuidV7,
} from '@yesson/contracts';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientDatabaseRow,
  type ClientDatabaseTemplate,
  type ClientPropertyDef,
  DEFAULT_VIEW_SETTINGS,
} from './types';

export const CLIENT_SYSTEM_TEMPLATES: readonly SystemTemplateCatalogItem[] = [
  {
    id: 'projects_and_tasks',
    name: 'Projects & Tasks',
    icon: '🎯',
    category: 'projects',
    description:
      'Connected Projects and Tasks databases with two-way relations, completion rollups, expandable sub-items, and Home My Tasks integration.',
    highlights: ['2-Way Relations', 'Completion Rollup', 'Sub-items', 'My Tasks'],
    creates_tasks_database: true,
    is_free: true,
  },
  {
    id: 'wiki_docs',
    name: 'Wiki & Docs',
    icon: '📚',
    category: 'docs',
    description:
      'Central knowledge base with document ownership, verification status hooks, expiry countdown formula, and categorized views.',
    highlights: ['Verification Hooks', 'Owner & Expiry', 'Formula Badge', 'Feed & Table'],
    creates_tasks_database: false,
    is_free: true,
  },
  {
    id: 'meeting_notes',
    name: 'Meeting Notes',
    icon: '🗓️',
    category: 'meetings',
    description:
      'Structured meeting archive with attendees, meeting type tags, calendar view, and a pre-filled agenda & action-items row template.',
    highlights: ['Row Template', 'Calendar & Feed', 'Attendees', 'Action Items'],
    creates_tasks_database: false,
    is_free: true,
  },
  {
    id: 'issue_tracker',
    name: 'Issue Tracker',
    icon: '🐛',
    category: 'engineering',
    description:
      'Bug and defect triage database with auto-incrementing ISS- IDs, priority & severity fields, public/internal intake Form, and My Tasks sync.',
    highlights: ['Unique ID (ISS-)', 'Intake Form', 'Kanban Board', 'My Tasks'],
    creates_tasks_database: true,
    is_free: true,
  },
  {
    id: 'sprints',
    name: 'Sprints',
    icon: '🏃',
    category: 'engineering',
    description:
      'Notion-style task-cycle workspace with Sprints cycle database, Sprint Tasks board, story points rollup, sub-items, and Home My Tasks binding.',
    highlights: ['Sprint Cycles', '2-Way Relations', 'Sub-items', 'My Tasks'],
    creates_tasks_database: true,
    is_free: true,
  },
] as const;

function isoOffsetDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function autoDetectTasksConfig(collection: ClientCollection): TasksDatabaseConfig | null {
  const assigneeProp = collection.properties.find((p) => p.type === 'person');
  const statusProp = collection.properties.find((p) => p.type === 'status');
  const dueProp = collection.properties.find((p) => p.type === 'date');
  if (!assigneeProp || !statusProp) return null;
  return {
    enabled: true,
    assignee_property_id: assigneeProp.id,
    status_property_id: statusProp.id,
    due_date_property_id: dueProp?.id ?? null,
  };
}

export interface ClientTemplateInstallBundle {
  templateId: SystemTemplateId;
  rootTitle: string;
  rootIcon: string;
  collections: ClientCollection[];
}

export function buildClientSystemTemplateInstall(
  templateId: SystemTemplateId,
  actorName: string,
): ClientTemplateInstallBundle {
  const now = new Date().toISOString();

  if (templateId === 'projects_and_tasks') {
    const projectsId = createUuidV7();
    const tasksId = createUuidV7();

    const projTitleId = createUuidV7();
    const projStatusId = createUuidV7();
    const projOwnerId = createUuidV7();
    const projTimelineId = createUuidV7();
    const projTasksRelId = createUuidV7();
    const projCompletionRollupId = createUuidV7();

    const taskTitleId = createUuidV7();
    const taskStatusId = createUuidV7();
    const taskAssigneeId = createUuidV7();
    const taskDueId = createUuidV7();
    const taskDoneId = createUuidV7();
    const taskPriorityId = createUuidV7();
    const taskProjRelId = createUuidV7();
    const taskParentRelId = createUuidV7();
    const taskSubRelId = createUuidV7();

    const projStatusCfg = createDefaultStatusConfig();
    const taskStatusCfg = createDefaultStatusConfig();

    const optHigh = createUuidV7();
    const optMed = createUuidV7();
    const optLow = createUuidV7();

    const projRowId = createUuidV7();
    const taskRow1Id = createUuidV7();
    const taskRow2Id = createUuidV7();
    const subTaskRowId = createUuidV7();

    const projectsCollection: ClientCollection = {
      id: projectsId,
      title: 'Projects',
      description: 'Track active projects and roll up task completion automatically.',
      icon: '📁',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'PRJ-',
      uniqueIdSeq: 1,
      properties: [
        {
          id: projTitleId,
          name: 'Project name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: projStatusId,
          name: 'Status',
          type: 'status',
          config: projStatusCfg as unknown as Record<string, unknown>,
          isPrimary: false,
          isVisible: true,
        },
        {
          id: projOwnerId,
          name: 'Owner',
          type: 'person',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: projTimelineId,
          name: 'Timeline',
          type: 'date',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: projTasksRelId,
          name: 'Tasks',
          type: 'relation',
          config: {
            target_collection_id: tasksId,
            relation_type: 'dual_property',
            synced_property_id: taskProjRelId,
            synced_property_name: 'Project',
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: projCompletionRollupId,
          name: 'Completion',
          type: 'rollup',
          config: {
            relation_property_id: projTasksRelId,
            rollup_property_id: taskDoneId,
            function: 'percent_checked',
          },
          isPrimary: false,
          isVisible: true,
        },
      ],
      views: [
        {
          id: createUuidV7(),
          name: 'All Projects',
          type: 'table',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
        {
          id: createUuidV7(),
          name: 'Timeline',
          type: 'timeline',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS, timelineDatePropertyId: projTimelineId },
        },
      ],
      rows: [
        {
          id: projRowId,
          collectionId: projectsId,
          title: 'Workspace Launch',
          icon: '🚀',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Coordinate deliverables across engineering, design, and docs.',
          properties: {
            [projStatusId]: projStatusCfg.options[1]!.id,
            [projOwnerId]: [actorName],
            [projTimelineId]: { start: isoOffsetDays(0), end: isoOffsetDays(14) },
            [projTasksRelId]: [taskRow1Id, taskRow2Id],
          },
          uniqueIdNumber: 1,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
      ],
      templates: [],
      defaultTemplateId: null,
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    const tasksCollection: ClientCollection = {
      id: tasksId,
      title: 'Tasks',
      description: 'Actionable tasks linked to Projects, with Sub-items and Home My Tasks sync.',
      icon: '✅',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'TSK-',
      uniqueIdSeq: 3,
      properties: [
        {
          id: taskTitleId,
          name: 'Task name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: taskStatusId,
          name: 'Status',
          type: 'status',
          config: taskStatusCfg as unknown as Record<string, unknown>,
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskAssigneeId,
          name: 'Assignee',
          type: 'person',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskDueId,
          name: 'Due Date',
          type: 'date',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskPriorityId,
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: optHigh, name: 'High', color: 'red' },
              { id: optMed, name: 'Medium', color: 'yellow' },
              { id: optLow, name: 'Low', color: 'blue' },
            ] satisfies SelectOption[],
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskDoneId,
          name: 'Done',
          type: 'checkbox',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskProjRelId,
          name: 'Project',
          type: 'relation',
          config: {
            target_collection_id: projectsId,
            relation_type: 'dual_property',
            synced_property_id: projTasksRelId,
            synced_property_name: 'Tasks',
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskParentRelId,
          name: 'Parent task',
          type: 'relation',
          config: {
            target_collection_id: tasksId,
            relation_type: 'dual_property',
            synced_property_id: taskSubRelId,
            synced_property_name: 'Sub-task',
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: taskSubRelId,
          name: 'Sub-task',
          type: 'relation',
          config: {
            target_collection_id: tasksId,
            relation_type: 'dual_property',
            synced_property_id: taskParentRelId,
            synced_property_name: 'Parent task',
          },
          isPrimary: false,
          isVisible: true,
        },
      ],
      views: [
        {
          id: createUuidV7(),
          name: 'All Tasks',
          type: 'table',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
        {
          id: createUuidV7(),
          name: 'By Status',
          type: 'board',
          filter: null,
          sorts: [],
          groupBy: {
            property_id: taskStatusId,
            hide_empty: false,
            direction: 'ascending',
            date_granularity: 'month',
            status_by: 'option',
          },
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
      ],
      rows: [
        {
          id: taskRow1Id,
          collectionId: tasksId,
          title: 'Finalize onboarding checklist',
          icon: '📝',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Ensure every starter template installs cleanly.',
          properties: {
            [taskStatusId]: taskStatusCfg.options[1]!.id,
            [taskAssigneeId]: [actorName],
            [taskDueId]: { start: isoOffsetDays(2) },
            [taskPriorityId]: optHigh,
            [taskDoneId]: false,
            [taskProjRelId]: [projRowId],
            [taskSubRelId]: [subTaskRowId],
          },
          uniqueIdNumber: 1,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: subTaskRowId,
          collectionId: tasksId,
          title: 'Verify My Tasks status sync',
          icon: '🔗',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Sub-task under Finalize onboarding checklist.',
          properties: {
            [taskStatusId]: taskStatusCfg.options[0]!.id,
            [taskAssigneeId]: [actorName],
            [taskDueId]: { start: isoOffsetDays(1) },
            [taskPriorityId]: optMed,
            [taskDoneId]: false,
            [taskParentRelId]: [taskRow1Id],
          },
          uniqueIdNumber: 2,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: taskRow2Id,
          collectionId: tasksId,
          title: 'Review project milestones',
          icon: '📌',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Audit milestone exit gates and documentation.',
          properties: {
            [taskStatusId]: taskStatusCfg.options[0]!.id,
            [taskAssigneeId]: [actorName],
            [taskDueId]: { start: isoOffsetDays(-1) },
            [taskPriorityId]: optMed,
            [taskDoneId]: false,
            [taskProjRelId]: [projRowId],
          },
          uniqueIdNumber: 3,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
      ],
      templates: [],
      defaultTemplateId: null,
      subItemsConfig: {
        enabled: true,
        parent_property_id: taskParentRelId,
        sub_item_property_id: taskSubRelId,
      },
      tasksConfig: {
        enabled: true,
        assignee_property_id: taskAssigneeId,
        status_property_id: taskStatusId,
        due_date_property_id: taskDueId,
      },
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    return {
      templateId,
      rootTitle: 'Projects & Tasks',
      rootIcon: '🎯',
      collections: [projectsCollection, tasksCollection],
    };
  }

  if (templateId === 'wiki_docs') {
    const wikiId = createUuidV7();
    const titleId = createUuidV7();
    const ownerId = createUuidV7();
    const verificationId = createUuidV7();
    const verifiedUntilId = createUuidV7();
    const categoryId = createUuidV7();
    const formulaId = createUuidV7();

    const optVerified = createUuidV7();
    const optNeedsReview = createUuidV7();
    const optUnverified = createUuidV7();
    const catGuide = createUuidV7();
    const catProcess = createUuidV7();

    const wikiCollection: ClientCollection = {
      id: wikiId,
      title: 'Team Wiki',
      description: 'Verified knowledge base with ownership and review expiry hooks.',
      icon: '📚',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'DOC-',
      uniqueIdSeq: 2,
      properties: [
        {
          id: titleId,
          name: 'Doc title',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: ownerId,
          name: 'Owner',
          type: 'person',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: verificationId,
          name: 'Verification',
          type: 'select',
          config: {
            options: [
              { id: optVerified, name: 'Verified', color: 'green' },
              { id: optNeedsReview, name: 'Needs Review', color: 'yellow' },
              { id: optUnverified, name: 'Unverified', color: 'gray' },
            ] satisfies SelectOption[],
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: verifiedUntilId,
          name: 'Verified Until',
          type: 'date',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: categoryId,
          name: 'Category',
          type: 'select',
          config: {
            options: [
              { id: catGuide, name: 'Guide', color: 'blue' },
              { id: catProcess, name: 'Process', color: 'purple' },
            ] satisfies SelectOption[],
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: formulaId,
          name: 'Verification Health',
          type: 'formula',
          config: {
            expression: 'if(prop("Verification") == "Verified", "✅ Verified", "⚠️ Review needed")',
          },
          isPrimary: false,
          isVisible: true,
        },
      ],
      views: [
        {
          id: createUuidV7(),
          name: 'All Pages',
          type: 'table',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
        {
          id: createUuidV7(),
          name: 'Recent Updates',
          type: 'feed',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
      ],
      rows: [
        {
          id: createUuidV7(),
          collectionId: wikiId,
          title: 'Team Handbook & Getting Started',
          icon: '📖',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Core onboarding guide, workspace conventions, and verification cadence.',
          properties: {
            [ownerId]: [actorName],
            [verificationId]: optVerified,
            [verifiedUntilId]: { start: isoOffsetDays(90) },
            [categoryId]: catGuide,
          },
          uniqueIdNumber: 1,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: createUuidV7(),
          collectionId: wikiId,
          title: 'Incident Response Runbook',
          icon: '🛡️',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Escalation paths, postmortem checklist, and rollback procedures.',
          properties: {
            [ownerId]: [actorName],
            [verificationId]: optNeedsReview,
            [verifiedUntilId]: { start: isoOffsetDays(7) },
            [categoryId]: catProcess,
          },
          uniqueIdNumber: 2,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
      ],
      templates: [],
      defaultTemplateId: null,
      wikiConfig: {
        enabled: true,
        owner_property_id: ownerId,
        verification_property_id: verificationId,
        verified_until_property_id: verifiedUntilId,
      },
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    return {
      templateId,
      rootTitle: 'Wiki & Docs',
      rootIcon: '📚',
      collections: [wikiCollection],
    };
  }

  if (templateId === 'meeting_notes') {
    const colId = createUuidV7();
    const titleId = createUuidV7();
    const typeId = createUuidV7();
    const dateId = createUuidV7();
    const attendeesId = createUuidV7();
    const summaryId = createUuidV7();

    const optStandup = createUuidV7();
    const optOneOnOne = createUuidV7();
    const optPlanning = createUuidV7();
    const tplId = createUuidV7();

    const templateDef: ClientDatabaseTemplate = {
      id: tplId,
      collectionId: colId,
      name: 'Standard Meeting @Today',
      icon: '🗓️',
      cover: null,
      defaultProperties: { [typeId]: optPlanning },
      bodyBlocks: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Agenda' }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Key updates' }] }],
            },
          ],
        },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Action Items' }] },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Follow up with owners' }] },
              ],
            },
          ],
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const meetingsCollection: ClientCollection = {
      id: colId,
      title: 'Meeting Notes',
      description: 'Capture agendas, attendees, decisions, and follow-up action items.',
      icon: '🗓️',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'MTG-',
      uniqueIdSeq: 1,
      properties: [
        {
          id: titleId,
          name: 'Meeting',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: typeId,
          name: 'Type',
          type: 'select',
          config: {
            options: [
              { id: optStandup, name: 'Standup', color: 'green' },
              { id: optOneOnOne, name: '1:1', color: 'blue' },
              { id: optPlanning, name: 'Planning', color: 'purple' },
            ] satisfies SelectOption[],
          },
          isPrimary: false,
          isVisible: true,
        },
        { id: dateId, name: 'Date', type: 'date', config: {}, isPrimary: false, isVisible: true },
        {
          id: attendeesId,
          name: 'Attendees',
          type: 'person',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: summaryId,
          name: 'Summary',
          type: 'text',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
      ],
      views: [
        {
          id: createUuidV7(),
          name: 'All Meetings',
          type: 'table',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: tplId,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
        {
          id: createUuidV7(),
          name: 'Calendar',
          type: 'calendar',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: tplId,
          settings: { ...DEFAULT_VIEW_SETTINGS, calendarDatePropertyId: dateId },
        },
      ],
      rows: [
        {
          id: createUuidV7(),
          collectionId: colId,
          title: 'Weekly Team Sync',
          icon: '🗓️',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Reviewed upcoming deliverables and resolved blockers.',
          properties: {
            [typeId]: optStandup,
            [dateId]: { start: isoOffsetDays(0) },
            [attendeesId]: [actorName],
            [summaryId]: 'All milestones on track.',
          },
          uniqueIdNumber: 1,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
      ],
      templates: [templateDef],
      defaultTemplateId: tplId,
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    return {
      templateId,
      rootTitle: 'Meeting Notes',
      rootIcon: '🗓️',
      collections: [meetingsCollection],
    };
  }

  if (templateId === 'issue_tracker') {
    const colId = createUuidV7();
    const titleId = createUuidV7();
    const uidId = createUuidV7();
    const statusId = createUuidV7();
    const priorityId = createUuidV7();
    const assigneeId = createUuidV7();
    const dueId = createUuidV7();

    const statusCfg = createDefaultStatusConfig();
    const optP0 = createUuidV7();
    const optP1 = createUuidV7();
    const optP2 = createUuidV7();

    const issuesCollection: ClientCollection = {
      id: colId,
      title: 'Issue Tracker',
      description:
        'Triage bugs and feature requests with Unique IDs, Kanban board, and intake Form.',
      icon: '🐛',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'ISS-',
      uniqueIdSeq: 1,
      properties: [
        { id: titleId, name: 'Issue', type: 'title', config: {}, isPrimary: true, isVisible: true },
        {
          id: uidId,
          name: 'ID',
          type: 'unique_id',
          config: { prefix: 'ISS-' },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: statusId,
          name: 'Status',
          type: 'status',
          config: statusCfg as unknown as Record<string, unknown>,
          isPrimary: false,
          isVisible: true,
        },
        {
          id: priorityId,
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: optP0, name: 'P0 Critical', color: 'red' },
              { id: optP1, name: 'P1 High', color: 'orange' },
              { id: optP2, name: 'P2 Normal', color: 'blue' },
            ] satisfies SelectOption[],
          },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: assigneeId,
          name: 'Assignee',
          type: 'person',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: dueId,
          name: 'Due Date',
          type: 'date',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
      ],
      views: [
        {
          id: createUuidV7(),
          name: 'All Issues',
          type: 'table',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
        {
          id: createUuidV7(),
          name: 'Board',
          type: 'board',
          filter: null,
          sorts: [],
          groupBy: {
            property_id: statusId,
            hide_empty: false,
            direction: 'ascending',
            date_granularity: 'month',
            status_by: 'option',
          },
          subGroupBy: null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        },
        {
          id: createUuidV7(),
          name: 'Report Issue Form',
          type: 'form',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: {
            ...DEFAULT_VIEW_SETTINGS,
            form: {
              title: 'Report an Issue',
              description: 'Submit a bug report directly into the Issue Tracker.',
              confirmationMessage: 'Issue submitted! The team will triage it shortly.',
              isPublic: false,
              acceptResponses: true,
              shareSlug: `issue-intake-${colId.slice(-8)}`,
              questions: [
                {
                  id: createUuidV7(),
                  property_id: titleId,
                  label: 'Issue summary',
                  help_text: 'Short, descriptive title',
                  required: true,
                  hidden: false,
                  order: 0,
                },
                {
                  id: createUuidV7(),
                  property_id: priorityId,
                  label: 'Priority',
                  help_text: '',
                  required: true,
                  hidden: false,
                  order: 1,
                },
              ],
            },
          },
        },
      ],
      rows: [
        {
          id: createUuidV7(),
          collectionId: colId,
          title: 'Fix keyboard focus ring in dark mode',
          icon: '🐞',
          cover: null,
          coverPosition: 50,
          contentSnippet: 'Ensure focus outlines meet contrast ratios in dark theme.',
          properties: {
            [statusId]: statusCfg.options[1]!.id,
            [priorityId]: optP1,
            [assigneeId]: [actorName],
            [dueId]: { start: isoOffsetDays(3) },
          },
          uniqueIdNumber: 1,
          createdBy: actorName,
          updatedBy: actorName,
          createdAt: now,
          updatedAt: now,
        },
      ],
      templates: [],
      defaultTemplateId: null,
      tasksConfig: {
        enabled: true,
        assignee_property_id: assigneeId,
        status_property_id: statusId,
        due_date_property_id: dueId,
      },
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    return {
      templateId,
      rootTitle: 'Issue Tracker',
      rootIcon: '🐛',
      collections: [issuesCollection],
    };
  }

  // 'sprints' — Notion's built-in Sprints task-cycle template (R3 exception)
  const sprintsId = createUuidV7();
  const sprintTasksId = createUuidV7();

  const sprintTitleId = createUuidV7();
  const sprintStatusId = createUuidV7();
  const sprintDatesId = createUuidV7();
  const sprintTasksRelId = createUuidV7();
  const sprintPointsRollupId = createUuidV7();

  const sTaskTitleId = createUuidV7();
  const sTaskStatusId = createUuidV7();
  const sTaskAssigneeId = createUuidV7();
  const sTaskDueId = createUuidV7();
  const sTaskPointsId = createUuidV7();
  const sTaskSprintRelId = createUuidV7();
  const sTaskParentId = createUuidV7();
  const sTaskSubId = createUuidV7();

  const optCurrent = createUuidV7();
  const optNext = createUuidV7();
  const optPast = createUuidV7();
  const taskStatusCfg = createDefaultStatusConfig();

  const sprint1Id = createUuidV7();
  const sprintTask1Id = createUuidV7();

  const sprintsCollection: ClientCollection = {
    id: sprintsId,
    title: 'Sprints',
    description: 'Manage timeboxed task cycles with status, dates, and story-point rollups.',
    icon: '🔄',
    isInline: false,
    isLocked: false,
    uniqueIdPrefix: 'SPR-',
    uniqueIdSeq: 1,
    properties: [
      {
        id: sprintTitleId,
        name: 'Sprint name',
        type: 'title',
        config: {},
        isPrimary: true,
        isVisible: true,
      },
      {
        id: sprintStatusId,
        name: 'Sprint status',
        type: 'select',
        config: {
          options: [
            { id: optCurrent, name: 'Current', color: 'green' },
            { id: optNext, name: 'Next', color: 'blue' },
            { id: optPast, name: 'Past', color: 'gray' },
          ] satisfies SelectOption[],
        },
        isPrimary: false,
        isVisible: true,
      },
      {
        id: sprintDatesId,
        name: 'Dates',
        type: 'date',
        config: {},
        isPrimary: false,
        isVisible: true,
      },
      {
        id: sprintTasksRelId,
        name: 'Tasks',
        type: 'relation',
        config: {
          target_collection_id: sprintTasksId,
          type: 'dual_property',
          synced_property_id: sTaskSprintRelId,
          synced_property_name: 'Sprint',
        },
        isPrimary: false,
        isVisible: true,
      },
      {
        id: sprintPointsRollupId,
        name: 'Total Points',
        type: 'rollup',
        config: {
          relation_property_id: sprintTasksRelId,
          rollup_property_id: sTaskPointsId,
          function: 'sum',
        },
        isPrimary: false,
        isVisible: true,
      },
    ],
    views: [
      {
        id: createUuidV7(),
        name: 'All Sprints',
        type: 'table',
        filter: null,
        sorts: [],
        groupBy: null,
        subGroupBy: null,
        defaultTemplateId: null,
        settings: { ...DEFAULT_VIEW_SETTINGS },
      },
    ],
    rows: [
      {
        id: sprint1Id,
        collectionId: sprintsId,
        title: 'Sprint 1',
        icon: '🏃',
        cover: null,
        coverPosition: 50,
        contentSnippet: 'Current two-week delivery cycle.',
        properties: {
          [sprintStatusId]: optCurrent,
          [sprintDatesId]: { start: isoOffsetDays(0), end: isoOffsetDays(13) },
          [sprintTasksRelId]: [sprintTask1Id],
        },
        uniqueIdNumber: 1,
        createdBy: actorName,
        updatedBy: actorName,
        createdAt: now,
        updatedAt: now,
      },
    ],
    templates: [],
    defaultTemplateId: null,
    rowPropertyVisibility: {},
    linkedViews: {},
  };

  const sprintTasksProps: ClientPropertyDef[] = [
    {
      id: sTaskTitleId,
      name: 'Task name',
      type: 'title',
      config: {},
      isPrimary: true,
      isVisible: true,
    },
    {
      id: sTaskStatusId,
      name: 'Status',
      type: 'status',
      config: taskStatusCfg as unknown as Record<string, unknown>,
      isPrimary: false,
      isVisible: true,
    },
    {
      id: sTaskAssigneeId,
      name: 'Assignee',
      type: 'person',
      config: {},
      isPrimary: false,
      isVisible: true,
    },
    {
      id: sTaskDueId,
      name: 'Due Date',
      type: 'date',
      config: {},
      isPrimary: false,
      isVisible: true,
    },
    {
      id: sTaskPointsId,
      name: 'Story Points',
      type: 'number',
      config: { format: 'number', display: 'plain' },
      isPrimary: false,
      isVisible: true,
    },
    {
      id: sTaskSprintRelId,
      name: 'Sprint',
      type: 'relation',
      config: {
        target_collection_id: sprintsId,
        type: 'dual_property',
        synced_property_id: sprintTasksRelId,
        synced_property_name: 'Tasks',
      },
      isPrimary: false,
      isVisible: true,
    },
    {
      id: sTaskParentId,
      name: 'Parent task',
      type: 'relation',
      config: {
        target_collection_id: sprintTasksId,
        type: 'dual_property',
        synced_property_id: sTaskSubId,
        synced_property_name: 'Sub-task',
      },
      isPrimary: false,
      isVisible: true,
    },
    {
      id: sTaskSubId,
      name: 'Sub-task',
      type: 'relation',
      config: {
        target_collection_id: sprintTasksId,
        type: 'dual_property',
        synced_property_id: sTaskParentId,
        synced_property_name: 'Parent task',
      },
      isPrimary: false,
      isVisible: true,
    },
  ];

  const sprintTasksViews: ClientCollectionView[] = [
    {
      id: createUuidV7(),
      name: 'Sprint Board',
      type: 'board',
      filter: null,
      sorts: [],
      groupBy: {
        property_id: sTaskStatusId,
        hide_empty: false,
        direction: 'ascending',
        date_granularity: 'month',
        status_by: 'option',
      },
      subGroupBy: null,
      defaultTemplateId: null,
      settings: { ...DEFAULT_VIEW_SETTINGS },
    },
    {
      id: createUuidV7(),
      name: 'Backlog',
      type: 'table',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      defaultTemplateId: null,
      settings: { ...DEFAULT_VIEW_SETTINGS },
    },
  ];

  const sprintTasksRows: ClientDatabaseRow[] = [
    {
      id: sprintTask1Id,
      collectionId: sprintTasksId,
      title: 'Ship sprint planning board',
      icon: '📋',
      cover: null,
      coverPosition: 50,
      contentSnippet: 'Complete Sprint 1 board workflow and My Tasks rollup.',
      properties: {
        [sTaskStatusId]: taskStatusCfg.options[1]!.id,
        [sTaskAssigneeId]: [actorName],
        [sTaskDueId]: { start: isoOffsetDays(4) },
        [sTaskPointsId]: 5,
        [sTaskSprintRelId]: [sprint1Id],
      },
      uniqueIdNumber: 1,
      createdBy: actorName,
      updatedBy: actorName,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const sprintTasksCollection: ClientCollection = {
    id: sprintTasksId,
    title: 'Sprint Tasks',
    description: 'Tasks scheduled into Sprint cycles and wired to Home My Tasks.',
    icon: '📋',
    isInline: false,
    isLocked: false,
    uniqueIdPrefix: 'SPT-',
    uniqueIdSeq: 1,
    properties: sprintTasksProps,
    views: sprintTasksViews,
    rows: sprintTasksRows,
    templates: [],
    defaultTemplateId: null,
    subItemsConfig: {
      enabled: true,
      parent_property_id: sTaskParentId,
      sub_item_property_id: sTaskSubId,
    },
    tasksConfig: {
      enabled: true,
      assignee_property_id: sTaskAssigneeId,
      status_property_id: sTaskStatusId,
      due_date_property_id: sTaskDueId,
    },
    rowPropertyVisibility: {},
    linkedViews: {},
  };

  return {
    templateId,
    rootTitle: 'Sprints',
    rootIcon: '🏃',
    collections: [sprintsCollection, sprintTasksCollection],
  };
}
