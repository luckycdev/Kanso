import { ownsImage } from './images.js';
import express from 'express';
import { z } from 'zod';
import { db, now, updateRow, saveOrder } from './db.js';
import { LIMITS, checkCount } from './limits.js';
import { trashProject } from './trash.js';
import {
  parse, httpError, idParam, dateStr, repoStr, urlStr, color,
  ISSUE_TYPES, ISSUE_STATUSES, IDEA_STATUSES, LEVELS,
} from './validate.js';

export const router = express.Router();

const title = z.string().trim().min(1, 'Title is required').max(200);
const desc = z.string().max(20000);

function ownProject(userId, id) {
  const p = db.prepare('SELECT * FROM projects WHERE id=? AND user_id=? AND deleted_at IS NULL').get(id, userId);
  if (!p) throw httpError(404, 'Project not found');
  return p;
}
function ownRow(table, userId, id, label) {
  // issues and ideas of a project in Recently deleted can't be changed until it is restored
  const r = db.prepare(`SELECT t.* FROM ${table} t JOIN projects p ON p.id=t.project_id WHERE t.id=? AND t.user_id=? AND p.deleted_at IS NULL`).get(id, userId);
  if (!r) throw httpError(404, `${label} not found`);
  return r;
}

/* ---------- projects ---------- */
const projectBase = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  color,
  description: z.string().max(2000),
  github_repo: repoStr,
  icon: z.string().regex(/^\/api\/images\/[0-9a-f-]{36}$/, 'Bad icon').nullable(),
});

router.get('/projects', (req, res) => {
  res.json(
    db.prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id=p.id AND i.status<>'done') AS open_issues,
        (SELECT COUNT(*) FROM ideas d WHERE d.project_id=p.id AND d.status<>'done') AS open_ideas
       FROM projects p WHERE p.user_id=? AND p.deleted_at IS NULL ORDER BY p.sort_order, p.id`
    ).all(req.user.id)
  );
});

// Projects keep an internal key column (unique per user) but it is never shown.
function makeKey(userId, name) {
  const base = name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'PRJ';
  let key = base, n = 1;
  while (db.prepare('SELECT 1 FROM projects WHERE user_id=? AND key=?').get(userId, key)) key = base + ++n;
  return key;
}

router.post('/projects', (req, res, next) => {
  try {
    const b = parse(projectBase.partial({ color: true, description: true, github_repo: true, icon: true }), req.body);
    checkCount('SELECT COUNT(*) n FROM projects WHERE user_id=? AND deleted_at IS NULL', [req.user.id], LIMITS.projects, 'projects');
    if (b.icon && !ownsImage(req.user.id, b.icon)) throw httpError(400, 'Unknown image');
    b.key = makeKey(req.user.id, b.name);
    const t = now();
    const info = db
      .prepare(`INSERT INTO projects (user_id,name,key,color,description,github_repo,icon,created_at,updated_at,sort_order)
                VALUES (?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(sort_order),0)+1 FROM projects WHERE user_id=?))`)
      .run(req.user.id, b.name, b.key, b.color || '#7b8cde', b.description || '', b.github_repo ?? null, b.icon ?? null, t, t, req.user.id);
    res.status(201).json(db.prepare('SELECT * FROM projects WHERE id=?').get(info.lastInsertRowid));
  } catch (e) { next(e); }
});

router.post('/projects/reorder', (req, res, next) => {
  try {
    const b = parse(z.object({ ids: z.array(z.number().int().positive()).max(5000) }).strict(), req.body);
    saveOrder('projects', req.user.id, b.ids);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/projects/:id', (req, res, next) => {
  try { res.json(ownProject(req.user.id, idParam(req.params.id))); } catch (e) { next(e); }
});

router.patch('/projects/:id', (req, res, next) => {
  try {
    const p = ownProject(req.user.id, idParam(req.params.id));
    const b = parse(projectBase.partial(), req.body);
    if (b.icon && !ownsImage(req.user.id, b.icon)) throw httpError(400, 'Unknown image');
    updateRow('projects', p.id, req.user.id, b);
    res.json(db.prepare('SELECT * FROM projects WHERE id=?').get(p.id));
  } catch (e) { next(e); }
});

router.delete('/projects/:id', (req, res, next) => {
  try {
    const p = ownProject(req.user.id, idParam(req.params.id));
    trashProject(req.user.id, p.id); // kept in Recently deleted, with everything in it
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- issues ---------- */
const issueBase = z.object({
  title,
  description: desc,
  type: z.enum(ISSUE_TYPES),
  status: z.enum(ISSUE_STATUSES),
  priority: z.enum(LEVELS),
  due_date: dateStr.nullable(),
  github_url: urlStr.nullable(),
});
const nextPos = (table, projectId, col, val) =>
  (db.prepare(`SELECT COALESCE(MAX(position),0)+1 p FROM ${table} WHERE project_id=? AND ${col}=?`).get(projectId, val).p);

function createIssue(userId, project, b) {
  const status = b.status || 'backlog';
  return db.transaction(() => {
    db.prepare('UPDATE projects SET issue_counter=issue_counter+1 WHERE id=?').run(project.id);
    const number = db.prepare('SELECT issue_counter n FROM projects WHERE id=?').get(project.id).n;
    const t = now();
    const info = db
      .prepare(`INSERT INTO issues (user_id,project_id,number,type,title,description,status,priority,position,due_date,github_url,created_at,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(userId, project.id, number, b.type || 'task', b.title, b.description || '', status, b.priority || 'none',
        nextPos('issues', project.id, 'status', status), b.due_date ?? null, b.github_url ?? null, t, t);
    return db.prepare('SELECT * FROM issues WHERE id=?').get(info.lastInsertRowid);
  })();
}

router.get('/projects/:id/issues', (req, res, next) => {
  try {
    const p = ownProject(req.user.id, idParam(req.params.id));
    res.json(db.prepare('SELECT * FROM issues WHERE project_id=? ORDER BY position, id').all(p.id));
  } catch (e) { next(e); }
});
router.post('/projects/:id/issues', (req, res, next) => {
  try {
    const p = ownProject(req.user.id, idParam(req.params.id));
    const b = parse(issueBase.partial({ description: true, type: true, status: true, priority: true, due_date: true, github_url: true }), req.body);
    checkCount('SELECT COUNT(*) n FROM issues WHERE project_id=?', [p.id], LIMITS.issuesPerProject, 'issues per project');
    res.status(201).json(createIssue(req.user.id, p, b));
  } catch (e) { next(e); }
});
router.patch('/issues/:id', (req, res, next) => {
  try {
    const i = ownRow('issues', req.user.id, idParam(req.params.id), 'Issue');
    const b = parse(issueBase.partial(), req.body);
    if (b.status && b.status !== i.status) b.position = nextPos('issues', i.project_id, 'status', b.status);
    updateRow('issues', i.id, req.user.id, b);
    res.json(db.prepare('SELECT * FROM issues WHERE id=?').get(i.id));
  } catch (e) { next(e); }
});
router.delete('/issues/:id', (req, res, next) => {
  try {
    const i = ownRow('issues', req.user.id, idParam(req.params.id), 'Issue');
    db.transaction(() => {
      db.prepare(`UPDATE events SET link_type=NULL, link_id=NULL WHERE user_id=? AND link_type='issue' AND link_id=?`).run(req.user.id, i.id);
      db.prepare('DELETE FROM issues WHERE id=?').run(i.id);
    })();
    res.json({ ok: true });
  } catch (e) { next(e); }
});

function reorder(table, statuses) {
  return (req, res, next) => {
    try {
      const p = ownProject(req.user.id, idParam(req.params.id));
      const b = parse(z.object({ status: z.enum(statuses), ids: z.array(z.number().int()).max(2000) }), req.body);
      const upd = db.prepare(`UPDATE ${table} SET status=?, position=?, updated_at=? WHERE id=? AND project_id=? AND user_id=?`);
      const t = now();
      db.transaction(() => b.ids.forEach((id, idx) => upd.run(b.status, idx + 1, t, id, p.id, req.user.id)))();
      res.json({ ok: true });
    } catch (e) { next(e); }
  };
}
router.post('/projects/:id/issues/reorder', reorder('issues', ISSUE_STATUSES));
router.post('/projects/:id/ideas/reorder', reorder('ideas', IDEA_STATUSES));

/* ---------- ideas ---------- */
const ideaBase = z.object({
  title, description: desc,
  status: z.enum(IDEA_STATUSES),
  urgency: z.enum(LEVELS),
  github_url: urlStr.nullable(),
});

router.get('/projects/:id/ideas', (req, res, next) => {
  try {
    const p = ownProject(req.user.id, idParam(req.params.id));
    res.json(db.prepare('SELECT * FROM ideas WHERE project_id=? ORDER BY position, id').all(p.id));
  } catch (e) { next(e); }
});
router.post('/projects/:id/ideas', (req, res, next) => {
  try {
    const p = ownProject(req.user.id, idParam(req.params.id));
    const b = parse(ideaBase.partial({ description: true, status: true, urgency: true, github_url: true }), req.body);
    checkCount('SELECT COUNT(*) n FROM ideas WHERE project_id=?', [p.id], LIMITS.ideasPerProject, 'ideas per project');
    const status = b.status || 'idea';
    const t = now();
    const info = db
      .prepare('INSERT INTO ideas (user_id,project_id,title,description,status,urgency,position,github_url,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(req.user.id, p.id, b.title, b.description || '', status, b.urgency || 'none', nextPos('ideas', p.id, 'status', status), b.github_url ?? null, t, t);
    res.status(201).json(db.prepare('SELECT * FROM ideas WHERE id=?').get(info.lastInsertRowid));
  } catch (e) { next(e); }
});
router.patch('/ideas/:id', (req, res, next) => {
  try {
    const i = ownRow('ideas', req.user.id, idParam(req.params.id), 'Idea');
    const b = parse(ideaBase.partial(), req.body);
    if (b.status && b.status !== i.status) b.position = nextPos('ideas', i.project_id, 'status', b.status);
    updateRow('ideas', i.id, req.user.id, b);
    res.json(db.prepare('SELECT * FROM ideas WHERE id=?').get(i.id));
  } catch (e) { next(e); }
});
router.delete('/ideas/:id', (req, res, next) => {
  try {
    const i = ownRow('ideas', req.user.id, idParam(req.params.id), 'Idea');
    db.transaction(() => {
      db.prepare(`UPDATE events SET link_type=NULL, link_id=NULL WHERE user_id=? AND link_type='idea' AND link_id=?`).run(req.user.id, i.id);
      db.prepare('DELETE FROM ideas WHERE id=?').run(i.id);
    })();
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// Turn an idea into a board issue (the idea is removed, calendar links follow the new issue).
router.post('/ideas/:id/promote', (req, res, next) => {
  try {
    const i = ownRow('ideas', req.user.id, idParam(req.params.id), 'Idea');
    const p = ownProject(req.user.id, i.project_id);
    const issue = db.transaction(() => {
      const created = createIssue(req.user.id, p, {
        title: i.title, description: i.description, type: 'task', status: 'backlog',
        priority: i.urgency, github_url: i.github_url,
      });
      db.prepare(`UPDATE events SET link_type='issue', link_id=? WHERE user_id=? AND link_type='idea' AND link_id=?`).run(created.id, req.user.id, i.id);
      db.prepare('DELETE FROM ideas WHERE id=?').run(i.id);
      return created;
    })();
    res.status(201).json(issue);
  } catch (e) { next(e); }
});

/* ---------- search (used by the calendar link picker) ---------- */
router.get('/items', (req, res) => {
  const q = String(req.query.q || '').slice(0, 100).replace(/[%_\\]/g, '\\$&');
  const like = `%${q}%`;
  const issues = db.prepare(
    `SELECT i.id, i.title, i.status, p.name AS pname, i.number, p.id AS project_id, p.color FROM issues i JOIN projects p ON p.id=i.project_id
     WHERE i.user_id=? AND p.deleted_at IS NULL AND i.status<>'done' AND (i.title LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\') ORDER BY i.updated_at DESC LIMIT 15`
  ).all(req.user.id, like, like).map((r) => ({ ...r, type: 'issue' }));
  const ideas = db.prepare(
    `SELECT d.id, d.title, d.status, p.name AS pname, p.id AS project_id, p.color FROM ideas d JOIN projects p ON p.id=d.project_id
     WHERE d.user_id=? AND p.deleted_at IS NULL AND d.status<>'done' AND d.title LIKE ? ESCAPE '\\' ORDER BY d.updated_at DESC LIMIT 15`
  ).all(req.user.id, like).map((r) => ({ ...r, type: 'idea' }));
  res.json([...issues, ...ideas]);
});
