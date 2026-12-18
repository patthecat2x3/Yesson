import type { SystemTemplateCatalogItem } from '@yesson/contracts';

/**
 * Built-in free starter system templates (MS-06 Part 4).
 *
 * Strictly adheres to R1 (zero paid marketplace, zero AI templates) and R3
 * (the "Sprints" template explicitly clones Notion's built-in user template).
 */
export const SYSTEM_TEMPLATE_CATALOG: readonly SystemTemplateCatalogItem[] = [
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
