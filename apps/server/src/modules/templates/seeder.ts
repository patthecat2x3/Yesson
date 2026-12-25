import {
  CreateCollectionTemplateRequestSchema,
  CreateCollectionViewRequestSchema,
  CreateDatabaseRowRequestSchema,
  CreatePageRequestSchema,
  type InstallSystemTemplateRequest,
  type InstallSystemTemplateResponse,
  type SystemTemplateCatalogItem,
  createDefaultStatusConfig,
  createUuidV7,
} from '@yesson/contracts';
import type { BlocksService } from '../blocks/service.js';
import type { DatabasesService } from '../databases/service.js';
import { SYSTEM_TEMPLATE_CATALOG } from './catalog.js';

function isoOffsetDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export class SystemTemplatesService {
  constructor(
    private readonly blocksService: BlocksService,
    private readonly databasesService: DatabasesService,
  ) {}

  listCatalog(): readonly SystemTemplateCatalogItem[] {
    return SYSTEM_TEMPLATE_CATALOG;
  }

  async installTemplate(
    input: InstallSystemTemplateRequest,
  ): Promise<InstallSystemTemplateResponse> {
    switch (input.template_id) {
      case 'projects_and_tasks':
        return this.installProjectsAndTasks(input);
      case 'wiki_docs':
        return this.installWikiDocs(input);
      case 'meeting_notes':
        return this.installMeetingNotes(input);
      case 'issue_tracker':
        return this.installIssueTracker(input);
      case 'sprints':
        return this.installSprints(input);
    }
  }

  private async installProjectsAndTasks(
    input: InstallSystemTemplateRequest,
  ): Promise<InstallSystemTemplateResponse> {
    const actorId = input.actor_id ?? null;
    const hub = await this.blocksService.createPage(
      CreatePageRequestSchema.parse({
        workspace_id: input.workspace_id,
        parent_id: input.parent_id ?? null,
        teamspace_id: input.teamspace_id ?? null,
        title: 'Projects & Tasks',
        icon_cover: { icon: { type: 'emoji', value: '🎯' } },
        actor_id: actorId,
      }),
    );

    const projectStatus = createDefaultStatusConfig();
    const projectsDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: hub.id,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Projects',
      description: 'Track active projects and roll up task completion automatically.',
      icon_cover: { icon: { type: 'emoji', value: '📁' } },
      is_inline: false,
      title_property_name: 'Project name',
      properties: [
        {
          name: 'Status',
          type: 'status',
          config: projectStatus as unknown as Record<string, unknown>,
        },
        { name: 'Owner', type: 'person', config: {} },
        { name: 'Timeline', type: 'date', config: {} },
        {
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: createUuidV7(), name: 'High', color: 'red' },
              { id: createUuidV7(), name: 'Medium', color: 'yellow' },
              { id: createUuidV7(), name: 'Low', color: 'blue' },
            ],
          },
        },
      ],
      default_view_name: 'All Projects',
      default_view_type: 'table',
      actor_id: actorId,
    });

    const taskStatus = createDefaultStatusConfig();
    const tasksDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: hub.id,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Tasks',
      description: 'Actionable tasks linked to Projects, with Sub-items and Home My Tasks sync.',
      icon_cover: { icon: { type: 'emoji', value: '✅' } },
      is_inline: false,
      title_property_name: 'Task name',
      properties: [
        {
          name: 'Status',
          type: 'status',
          config: taskStatus as unknown as Record<string, unknown>,
        },
        { name: 'Assignee', type: 'person', config: {} },
        { name: 'Due Date', type: 'date', config: {} },
        { name: 'Done', type: 'checkbox', config: {} },
        {
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: createUuidV7(), name: 'High', color: 'red' },
              { id: createUuidV7(), name: 'Medium', color: 'yellow' },
              { id: createUuidV7(), name: 'Low', color: 'blue' },
            ],
          },
        },
      ],
      default_view_name: 'All Tasks',
      default_view_type: 'table',
      actor_id: actorId,
    });

    // 2-way synced Relation: Tasks -> Projects (auto-creates "Tasks" reverse property on Projects)
    const projectRelProp = await this.databasesService.addProperty(tasksDb.id, {
      workspace_id: input.workspace_id,
      name: 'Project',
      type: 'relation',
      config: {
        target_collection_id: projectsDb.id,
        relation_type: 'dual_property',
        synced_property_name: 'Tasks',
      },
      is_visible: true,
      actor_id: actorId,
    });

    // Enable Sub-items on Tasks
    await this.databasesService.enableSubItems(tasksDb.id, {
      workspace_id: input.workspace_id,
      enabled: true,
      parent_property_name: 'Parent task',
      sub_item_property_name: 'Sub-task',
      actor_id: actorId,
    });

    // Add Rollup (% checked on Done) to Projects
    const projectsRefreshed = await this.databasesService.getCollection(
      input.workspace_id,
      projectsDb.id,
    );
    const projectsTasksRel = projectsRefreshed.properties.find((p) => p.type === 'relation');
    const taskDoneProp = tasksDb.properties.find((p) => p.name === 'Done');
    if (projectsTasksRel && taskDoneProp) {
      await this.databasesService.addProperty(projectsDb.id, {
        workspace_id: input.workspace_id,
        name: 'Completion',
        type: 'rollup',
        config: {
          relation_property_id: projectsTasksRel.id,
          rollup_property_id: taskDoneProp.id,
          function: 'percent_checked',
        },
        is_visible: true,
        actor_id: actorId,
      });
    }

    // Wire Tasks DB into Home My Tasks
    const taskStatusProp = tasksDb.properties.find((p) => p.type === 'status')!;
    const taskAssigneeProp = tasksDb.properties.find((p) => p.type === 'person')!;
    const taskDueProp = tasksDb.properties.find((p) => p.type === 'date')!;
    await this.databasesService.updateTasksConfig(tasksDb.id, {
      workspace_id: input.workspace_id,
      assignee_property_id: taskAssigneeProp.id,
      status_property_id: taskStatusProp.id,
      due_date_property_id: taskDueProp.id,
      actor_id: actorId,
    });

    // Add Board view on Tasks
    await this.databasesService.createView(
      tasksDb.id,
      CreateCollectionViewRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'By Status',
        type: 'board',
        group_by: { property_id: taskStatusProp.id },
        actor_id: actorId,
      }),
    );

    // Seed starter Project & Tasks
    const projStatusProp = projectsDb.properties.find((p) => p.type === 'status')!;
    const projOwnerProp = projectsDb.properties.find((p) => p.type === 'person')!;
    const projTimelineProp = projectsDb.properties.find((p) => p.type === 'date')!;
    const projRow = await this.databasesService.createRow(
      projectsDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Workspace Launch',
        properties: {
          [projStatusProp.id]: projectStatus.options[1]!.id,
          ...(actorId ? { [projOwnerProp.id]: [actorId] } : {}),
          [projTimelineProp.id]: { start: isoOffsetDays(0), end: isoOffsetDays(14) },
        },
        actor_id: actorId,
      }),
    );

    const taskRow1 = await this.databasesService.createRow(
      tasksDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Finalize onboarding checklist',
        properties: {
          [taskStatusProp.id]: taskStatus.options[1]!.id,
          ...(actorId ? { [taskAssigneeProp.id]: [actorId] } : {}),
          [taskDueProp.id]: { start: isoOffsetDays(2) },
          [taskDoneProp!.id]: false,
          [projectRelProp.id]: [projRow.id],
        },
        actor_id: actorId,
      }),
    );

    const taskRow2 = await this.databasesService.createRow(
      tasksDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Review project milestones',
        properties: {
          [taskStatusProp.id]: taskStatus.options[0]!.id,
          ...(actorId ? { [taskAssigneeProp.id]: [actorId] } : {}),
          [taskDueProp.id]: { start: isoOffsetDays(5) },
          [taskDoneProp!.id]: false,
          [projectRelProp.id]: [projRow.id],
        },
        actor_id: actorId,
      }),
    );

    return {
      template_id: 'projects_and_tasks',
      root_page_id: hub.id,
      root_title: hub.title,
      created_page_ids: [
        hub.id,
        projectsDb.block_id,
        tasksDb.block_id,
        projRow.id,
        taskRow1.id,
        taskRow2.id,
      ],
      created_collection_ids: [projectsDb.id, tasksDb.id],
      tasks_collection_ids: [tasksDb.id],
    };
  }

  private async installWikiDocs(
    input: InstallSystemTemplateRequest,
  ): Promise<InstallSystemTemplateResponse> {
    const actorId = input.actor_id ?? null;
    const hub = await this.blocksService.createPage(
      CreatePageRequestSchema.parse({
        workspace_id: input.workspace_id,
        parent_id: input.parent_id ?? null,
        teamspace_id: input.teamspace_id ?? null,
        title: 'Wiki & Docs',
        icon_cover: { icon: { type: 'emoji', value: '📚' } },
        actor_id: actorId,
      }),
    );

    const optVerified = createUuidV7();
    const optNeedsReview = createUuidV7();
    const optUnverified = createUuidV7();
    const catGuide = createUuidV7();
    const catProcess = createUuidV7();
    const catRef = createUuidV7();

    const wikiDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: hub.id,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Team Wiki',
      description: 'Verified knowledge base with ownership and review expiry hooks.',
      icon_cover: { icon: { type: 'emoji', value: '📖' } },
      is_inline: false,
      title_property_name: 'Doc title',
      properties: [
        { name: 'Owner', type: 'person', config: {} },
        {
          name: 'Verification',
          type: 'select',
          config: {
            options: [
              { id: optVerified, name: 'Verified', color: 'green' },
              { id: optNeedsReview, name: 'Needs Review', color: 'yellow' },
              { id: optUnverified, name: 'Unverified', color: 'gray' },
            ],
          },
        },
        { name: 'Verified Until', type: 'date', config: {} },
        {
          name: 'Category',
          type: 'select',
          config: {
            options: [
              { id: catGuide, name: 'Guide', color: 'blue' },
              { id: catProcess, name: 'Process', color: 'purple' },
              { id: catRef, name: 'Reference', color: 'orange' },
            ],
          },
        },
        {
          name: 'Tags',
          type: 'multi_select',
          config: {
            options: [
              { id: createUuidV7(), name: 'Onboarding', color: 'blue' },
              { id: createUuidV7(), name: 'Engineering', color: 'green' },
              { id: createUuidV7(), name: 'Operations', color: 'yellow' },
            ],
          },
        },
        {
          name: 'Verification Health',
          type: 'formula',
          config: {
            expression: 'if(prop("Verification") == "Verified", "✅ Verified", "⚠️ Review needed")',
          },
        },
      ],
      default_view_name: 'All Pages',
      default_view_type: 'table',
      actor_id: actorId,
    });

    const ownerProp = wikiDb.properties.find((p) => p.name === 'Owner')!;
    const verificationProp = wikiDb.properties.find((p) => p.name === 'Verification')!;
    const verifiedUntilProp = wikiDb.properties.find((p) => p.name === 'Verified Until')!;
    const categoryProp = wikiDb.properties.find((p) => p.name === 'Category')!;

    await this.databasesService.updateWikiConfig(wikiDb.id, input.workspace_id, {
      enabled: true,
      owner_property_id: ownerProp.id,
      verification_property_id: verificationProp.id,
      verified_until_property_id: verifiedUntilProp.id,
    });

    await this.databasesService.createView(
      wikiDb.id,
      CreateCollectionViewRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'Recent Updates',
        type: 'feed',
        actor_id: actorId,
      }),
    );

    const docRow = await this.databasesService.createRow(
      wikiDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Team Handbook & Getting Started',
        properties: {
          ...(actorId ? { [ownerProp.id]: [actorId] } : {}),
          [verificationProp.id]: optVerified,
          [verifiedUntilProp.id]: { start: isoOffsetDays(90) },
          [categoryProp.id]: catGuide,
        },
        actor_id: actorId,
      }),
    );

    return {
      template_id: 'wiki_docs',
      root_page_id: hub.id,
      root_title: hub.title,
      created_page_ids: [hub.id, wikiDb.block_id, docRow.id],
      created_collection_ids: [wikiDb.id],
      tasks_collection_ids: [],
    };
  }

  private async installMeetingNotes(
    input: InstallSystemTemplateRequest,
  ): Promise<InstallSystemTemplateResponse> {
    const actorId = input.actor_id ?? null;
    const optStandup = createUuidV7();
    const optOneOnOne = createUuidV7();
    const optPlanning = createUuidV7();
    const optRetro = createUuidV7();

    const meetingsDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: input.parent_id ?? null,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Meeting Notes',
      description: 'Capture agendas, attendees, decisions, and follow-up action items.',
      icon_cover: { icon: { type: 'emoji', value: '🗓️' } },
      is_inline: false,
      title_property_name: 'Meeting',
      properties: [
        {
          name: 'Type',
          type: 'select',
          config: {
            options: [
              { id: optStandup, name: 'Standup', color: 'green' },
              { id: optOneOnOne, name: '1:1', color: 'blue' },
              { id: optPlanning, name: 'Planning', color: 'purple' },
              { id: optRetro, name: 'Retrospective', color: 'orange' },
            ],
          },
        },
        { name: 'Date', type: 'date', config: {} },
        { name: 'Attendees', type: 'person', config: {} },
        { name: 'Summary', type: 'text', config: {} },
      ],
      default_view_name: 'All Meetings',
      default_view_type: 'table',
      actor_id: actorId,
    });

    const typeProp = meetingsDb.properties.find((p) => p.name === 'Type')!;
    const dateProp = meetingsDb.properties.find((p) => p.name === 'Date')!;
    const attendeesProp = meetingsDb.properties.find((p) => p.name === 'Attendees')!;

    await this.databasesService.createView(
      meetingsDb.id,
      CreateCollectionViewRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'Calendar',
        type: 'calendar',
        view_settings: { calendarDatePropertyId: dateProp.id },
        actor_id: actorId,
      }),
    );

    await this.databasesService.createTemplate(
      meetingsDb.id,
      CreateCollectionTemplateRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'Standard Meeting @Today',
        default_properties: {
          [typeProp.id]: optPlanning,
        },
        is_default: true,
        actor_id: actorId,
      }),
    );

    const sampleRow = await this.databasesService.createRow(
      meetingsDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Weekly Team Sync',
        properties: {
          [typeProp.id]: optStandup,
          [dateProp.id]: { start: isoOffsetDays(0) },
          ...(actorId ? { [attendeesProp.id]: [actorId] } : {}),
        },
        actor_id: actorId,
      }),
    );

    return {
      template_id: 'meeting_notes',
      root_page_id: meetingsDb.block_id,
      root_title: meetingsDb.title,
      created_page_ids: [meetingsDb.block_id, sampleRow.id],
      created_collection_ids: [meetingsDb.id],
      tasks_collection_ids: [],
    };
  }

  private async installIssueTracker(
    input: InstallSystemTemplateRequest,
  ): Promise<InstallSystemTemplateResponse> {
    const actorId = input.actor_id ?? null;
    const statusConfig = createDefaultStatusConfig();
    const optP0 = createUuidV7();
    const optP1 = createUuidV7();
    const optP2 = createUuidV7();
    const optBug = createUuidV7();
    const optFeature = createUuidV7();

    const issuesDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: input.parent_id ?? null,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Issue Tracker',
      description:
        'Triage bugs and feature requests with Unique IDs, Kanban board, and intake Form.',
      icon_cover: { icon: { type: 'emoji', value: '🐛' } },
      is_inline: false,
      title_property_name: 'Issue',
      properties: [
        { name: 'ID', type: 'unique_id', config: { prefix: 'ISS-' } },
        {
          name: 'Status',
          type: 'status',
          config: statusConfig as unknown as Record<string, unknown>,
        },
        {
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: optP0, name: 'P0 Critical', color: 'red' },
              { id: optP1, name: 'P1 High', color: 'orange' },
              { id: optP2, name: 'P2 Normal', color: 'blue' },
            ],
          },
        },
        {
          name: 'Type',
          type: 'select',
          config: {
            options: [
              { id: optBug, name: 'Bug', color: 'red' },
              { id: optFeature, name: 'Feature', color: 'green' },
            ],
          },
        },
        { name: 'Assignee', type: 'person', config: {} },
        { name: 'Due Date', type: 'date', config: {} },
      ],
      default_view_name: 'All Issues',
      default_view_type: 'table',
      actor_id: actorId,
    });

    const statusProp = issuesDb.properties.find((p) => p.type === 'status')!;
    const priorityProp = issuesDb.properties.find((p) => p.name === 'Priority')!;
    const typeProp = issuesDb.properties.find((p) => p.name === 'Type')!;
    const assigneeProp = issuesDb.properties.find((p) => p.type === 'person')!;
    const dueProp = issuesDb.properties.find((p) => p.type === 'date')!;

    await this.databasesService.updateTasksConfig(issuesDb.id, {
      workspace_id: input.workspace_id,
      assignee_property_id: assigneeProp.id,
      status_property_id: statusProp.id,
      due_date_property_id: dueProp.id,
      actor_id: actorId,
    });

    await this.databasesService.createView(
      issuesDb.id,
      CreateCollectionViewRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'Board',
        type: 'board',
        group_by: { property_id: statusProp.id },
        actor_id: actorId,
      }),
    );

    await this.databasesService.createView(
      issuesDb.id,
      CreateCollectionViewRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'Report Issue Form',
        type: 'form',
        view_settings: {
          form: {
            title: 'Report an Issue',
            description: 'Submit a bug report or feature request directly into the Issue Tracker.',
            confirmationMessage: 'Issue submitted! The team will triage it shortly.',
            isPublic: false,
            acceptResponses: true,
            shareSlug: `issue-intake-${issuesDb.id.slice(-8)}`,
            questions: [
              {
                id: createUuidV7(),
                property_id: issuesDb.properties.find((p) => p.is_primary)!.id,
                label: 'Issue summary',
                help_text: 'Short, descriptive title',
                required: true,
              },
              {
                id: createUuidV7(),
                property_id: priorityProp.id,
                label: 'Priority',
                help_text: '',
                required: true,
              },
            ],
          },
        },
        actor_id: actorId,
      }),
    );

    const issueRow = await this.databasesService.createRow(
      issuesDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Fix keyboard focus ring in dark mode',
        properties: {
          [statusProp.id]: statusConfig.options[1]!.id,
          [priorityProp.id]: optP1,
          [typeProp.id]: optBug,
          ...(actorId ? { [assigneeProp.id]: [actorId] } : {}),
          [dueProp.id]: { start: isoOffsetDays(3) },
        },
        actor_id: actorId,
      }),
    );

    return {
      template_id: 'issue_tracker',
      root_page_id: issuesDb.block_id,
      root_title: issuesDb.title,
      created_page_ids: [issuesDb.block_id, issueRow.id],
      created_collection_ids: [issuesDb.id],
      tasks_collection_ids: [issuesDb.id],
    };
  }

  private async installSprints(
    input: InstallSystemTemplateRequest,
  ): Promise<InstallSystemTemplateResponse> {
    const actorId = input.actor_id ?? null;
    const hub = await this.blocksService.createPage(
      CreatePageRequestSchema.parse({
        workspace_id: input.workspace_id,
        parent_id: input.parent_id ?? null,
        teamspace_id: input.teamspace_id ?? null,
        title: 'Sprints',
        icon_cover: { icon: { type: 'emoji', value: '🏃' } },
        actor_id: actorId,
      }),
    );

    const optCurrent = createUuidV7();
    const optNext = createUuidV7();
    const optPast = createUuidV7();

    const sprintsDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: hub.id,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Sprints',
      description: 'Manage timeboxed task cycles with status, dates, and velocity rollups.',
      icon_cover: { icon: { type: 'emoji', value: '🔄' } },
      is_inline: false,
      title_property_name: 'Sprint name',
      properties: [
        {
          name: 'Sprint status',
          type: 'select',
          config: {
            options: [
              { id: optCurrent, name: 'Current', color: 'green' },
              { id: optNext, name: 'Next', color: 'blue' },
              { id: optPast, name: 'Past', color: 'gray' },
            ],
          },
        },
        { name: 'Dates', type: 'date', config: {} },
      ],
      default_view_name: 'All Sprints',
      default_view_type: 'table',
      actor_id: actorId,
    });

    const taskStatus = createDefaultStatusConfig();
    const sprintTasksDb = await this.databasesService.createCollection({
      workspace_id: input.workspace_id,
      parent_id: hub.id,
      teamspace_id: input.teamspace_id ?? null,
      title: 'Sprint Tasks',
      description: 'Tasks scheduled into Sprint cycles and wired to Home My Tasks.',
      icon_cover: { icon: { type: 'emoji', value: '📋' } },
      is_inline: false,
      title_property_name: 'Task name',
      properties: [
        {
          name: 'Status',
          type: 'status',
          config: taskStatus as unknown as Record<string, unknown>,
        },
        { name: 'Assignee', type: 'person', config: {} },
        { name: 'Due Date', type: 'date', config: {} },
        { name: 'Story Points', type: 'number', config: { format: 'number', display: 'plain' } },
        { name: 'Done', type: 'checkbox', config: {} },
      ],
      default_view_name: 'Sprint Board',
      default_view_type: 'board',
      actor_id: actorId,
    });

    // 2-way synced Relation: Sprint Tasks <-> Sprints
    const sprintRelProp = await this.databasesService.addProperty(sprintTasksDb.id, {
      workspace_id: input.workspace_id,
      name: 'Sprint',
      type: 'relation',
      config: {
        target_collection_id: sprintsDb.id,
        relation_type: 'dual_property',
        synced_property_name: 'Tasks',
      },
      is_visible: true,
      actor_id: actorId,
    });

    // Enable Sub-items on Sprint Tasks
    await this.databasesService.enableSubItems(sprintTasksDb.id, {
      workspace_id: input.workspace_id,
      enabled: true,
      parent_property_name: 'Parent task',
      sub_item_property_name: 'Sub-task',
      actor_id: actorId,
    });

    // Rollup total Story Points on Sprints
    const sprintsRefreshed = await this.databasesService.getCollection(
      input.workspace_id,
      sprintsDb.id,
    );
    const sprintsTasksRel = sprintsRefreshed.properties.find((p) => p.type === 'relation');
    const pointsProp = sprintTasksDb.properties.find((p) => p.name === 'Story Points');
    if (sprintsTasksRel && pointsProp) {
      await this.databasesService.addProperty(sprintsDb.id, {
        workspace_id: input.workspace_id,
        name: 'Total Points',
        type: 'rollup',
        config: {
          relation_property_id: sprintsTasksRel.id,
          rollup_property_id: pointsProp.id,
          function: 'sum',
        },
        is_visible: true,
        actor_id: actorId,
      });
    }

    // Wire Sprint Tasks into Home My Tasks
    const taskStatusProp = sprintTasksDb.properties.find((p) => p.type === 'status')!;
    const taskAssigneeProp = sprintTasksDb.properties.find((p) => p.type === 'person')!;
    const taskDueProp = sprintTasksDb.properties.find((p) => p.type === 'date')!;
    await this.databasesService.updateTasksConfig(sprintTasksDb.id, {
      workspace_id: input.workspace_id,
      assignee_property_id: taskAssigneeProp.id,
      status_property_id: taskStatusProp.id,
      due_date_property_id: taskDueProp.id,
      actor_id: actorId,
    });

    // Add Backlog table view
    await this.databasesService.createView(
      sprintTasksDb.id,
      CreateCollectionViewRequestSchema.parse({
        workspace_id: input.workspace_id,
        name: 'Backlog',
        type: 'table',
        actor_id: actorId,
      }),
    );

    const sprintStatusProp = sprintsDb.properties.find((p) => p.name === 'Sprint status')!;
    const sprintDatesProp = sprintsDb.properties.find((p) => p.name === 'Dates')!;
    const sprint1 = await this.databasesService.createRow(
      sprintsDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Sprint 1',
        properties: {
          [sprintStatusProp.id]: optCurrent,
          [sprintDatesProp.id]: { start: isoOffsetDays(0), end: isoOffsetDays(13) },
        },
        actor_id: actorId,
      }),
    );

    const sprintTask1 = await this.databasesService.createRow(
      sprintTasksDb.id,
      CreateDatabaseRowRequestSchema.parse({
        workspace_id: input.workspace_id,
        title: 'Ship sprint planning board',
        properties: {
          [taskStatusProp.id]: taskStatus.options[1]!.id,
          ...(actorId ? { [taskAssigneeProp.id]: [actorId] } : {}),
          [taskDueProp.id]: { start: isoOffsetDays(4) },
          [pointsProp!.id]: 5,
          [sprintRelProp.id]: [sprint1.id],
        },
        actor_id: actorId,
      }),
    );

    return {
      template_id: 'sprints',
      root_page_id: hub.id,
      root_title: hub.title,
      created_page_ids: [
        hub.id,
        sprintsDb.block_id,
        sprintTasksDb.block_id,
        sprint1.id,
        sprintTask1.id,
      ],
      created_collection_ids: [sprintsDb.id, sprintTasksDb.id],
      tasks_collection_ids: [sprintTasksDb.id],
    };
  }
}
