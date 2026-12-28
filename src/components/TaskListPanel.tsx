import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlanTask } from '../types';
import { nextTaskName } from '../lib/tasks';
import { addDaysISO, formatDateCN } from '../lib/time';
import Modal from './Modal';
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  EditIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from './Icons';

interface TaskListPanelProps {
  tasks: PlanTask[];
  activeTaskId: string;
  busy: boolean;
  onSwitch: (id: string) => void;
  onCreate: (name: string, withSample: boolean) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** 移动端弹窗中使用：选择/新建后关闭弹窗 */
  onRequestClose?: () => void;
  /** 弹窗中已有外层标题，隐藏面板内标题并始终显示操作按钮 */
  hideTitle?: boolean;
  /** 桌面端：收起任务列表为窄条 */
  onCollapse?: () => void;
}

type Dialog = { mode: 'create' } | { mode: 'rename'; id: string } | { mode: 'delete'; id: string } | null;

function taskSummary(task: PlanTask) {
  const stops = task.plan ? task.plan.days.reduce((n, d) => n + d.stops.length, 0) : 0;
  const unassigned = task.plan?.unassigned.length ?? 0;
  return { stops, unassigned };
}

export default function TaskListPanel({
  tasks,
  activeTaskId,
  busy,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
  onRequestClose,
  hideTitle = false,
  onCollapse,
}: TaskListPanelProps) {
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [withSample, setWithSample] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!dialog || dialog.mode === 'delete') return;
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(t);
  }, [dialog]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? tasks.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.places.some((p) => p.name.toLowerCase().includes(q)),
        )
      : tasks;
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [tasks, query]);

  function openCreate() {
    setName(nextTaskName(tasks));
    setWithSample(false);
    setDialog({ mode: 'create' });
  }

  function openRename(task: PlanTask) {
    setName(task.name);
    setDialog({ mode: 'rename', id: task.id });
  }

  function submitName() {
    const trimmed = name.trim();
    if (!trimmed || !dialog) return;
    if (dialog.mode === 'create') {
      onCreate(trimmed, withSample);
      setDialog(null);
      onRequestClose?.();
    } else if (dialog.mode === 'rename') {
      onRename(dialog.id, trimmed);
      setDialog(null);
    }
  }

  const deleteTarget = dialog?.mode === 'delete' ? tasks.find((t) => t.id === dialog.id) : null;

  return (
    <div className={`task-list-panel${hideTitle ? ' is-modal' : ''}`}>
      <div className="task-list-head">
        {hideTitle ? (
          <span className="task-list-hint">共 {tasks.length} 条规划任务</span>
        ) : (
          <div className="task-list-title">
            <span>规划任务</span>
            <span className="task-count">{tasks.length}</span>
          </div>
        )}
        <div className="task-list-head-actions">
          <button
            className="btn btn-primary btn-sm task-new"
            type="button"
            onClick={openCreate}
            disabled={busy}
            title="新建规划任务"
          >
            <PlusIcon size={14} />
            新建
          </button>
          {onCollapse && (
            <button
              type="button"
              className="icon-btn rail-collapse-btn"
              onClick={onCollapse}
              title="收起任务列表"
              aria-label="收起任务列表"
            >
              <ChevronDownIcon size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="task-search">
        <SearchIcon size={14} />
        <input
          type="search"
          value={query}
          placeholder="搜索任务名称或地点"
          aria-label="搜索规划任务"
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="task-search-clear"
            onClick={() => setQuery('')}
            aria-label="清空搜索"
            title="清空搜索"
          >
            <CloseIcon size={13} />
          </button>
        )}
      </div>

      <div className="task-list">
        {filtered.map((task) => {
          const active = task.id === activeTaskId;
          const { stops, unassigned } = taskSummary(task);
          const modeLabel = task.settings.mode === 'cycling' ? '骑行' : '步行';
          return (
            <div key={task.id} className={`task-item${active ? ' is-active' : ''}`}>
              <button
                type="button"
                className="task-item-main"
                onClick={() => {
                  onSwitch(task.id);
                  onRequestClose?.();
                }}
                aria-current={active ? 'true' : undefined}
              >
                <span className="task-item-name">{task.name}</span>
                <span className="task-item-meta">
                  {modeLabel} · {task.settings.days} 天 · {task.places.length} 地点
                </span>
                <span className="task-item-sub">
                  {task.plan ? `已规划 ${stops} 站` : '未规划'}
                  {unassigned > 0 ? ` · ${unassigned} 个未安排` : ''} ·{' '}
                  {formatDateCN(addDaysISO(task.settings.startDate, 0))}
                </span>
              </button>
              <div className="task-item-actions">
                <button
                  type="button"
                  className="icon-btn"
                  title={`重命名「${task.name}」`}
                  aria-label={`重命名 ${task.name}`}
                  disabled={busy}
                  onClick={() => openRename(task)}
                >
                  <EditIcon size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn danger"
                  title={tasks.length <= 1 ? '至少保留一条规划任务' : `删除「${task.name}」`}
                  aria-label={`删除 ${task.name}`}
                  disabled={busy || tasks.length <= 1}
                  onClick={() => setDialog({ mode: 'delete', id: task.id })}
                >
                  <TrashIcon size={14} />
                </button>
              </div>
            </div>
          );
        })}
        {!filtered.length && (
          <div className="task-empty">
            {query.trim() ? `没有找到包含「${query.trim()}」的规划任务` : '还没有规划任务，点击右上角「新建」开始'}
          </div>
        )}
      </div>

      {dialog?.mode === 'create' && (
        <Modal
          title="新建规划任务"
          subtitle="每条任务独立保存地点、设置与行程方案，可随时切换。"
          onClose={() => setDialog(null)}
          footer={
            <>
              <button className="btn" type="button" onClick={() => setDialog(null)}>
                取消
              </button>
              <button className="btn btn-primary" type="button" onClick={submitName} disabled={!name.trim()}>
                <CheckIcon size={15} />
                创建
              </button>
            </>
          }
        >
          <div className="form-grid">
            <label className="field">
              <span className="field-label">任务名称</span>
              <input
                ref={inputRef}
                type="text"
                value={name}
                maxLength={40}
                placeholder="例如：杭州周末、成都三日游"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitName();
                }}
              />
            </label>
            <label className="task-check">
              <input
                type="checkbox"
                checked={withSample}
                onChange={(e) => setWithSample(e.target.checked)}
              />
              <span>使用杭州两日步行示例地点初始化（不勾选则为空白任务）</span>
            </label>
          </div>
        </Modal>
      )}

      {dialog?.mode === 'rename' && (
        <Modal
          title="重命名规划任务"
          onClose={() => setDialog(null)}
          footer={
            <>
              <button className="btn" type="button" onClick={() => setDialog(null)}>
                取消
              </button>
              <button className="btn btn-primary" type="button" onClick={submitName} disabled={!name.trim()}>
                <CheckIcon size={15} />
                保存
              </button>
            </>
          }
        >
          <label className="field">
            <span className="field-label">任务名称</span>
            <input
              ref={inputRef}
              type="text"
              value={name}
              maxLength={40}
              placeholder="任务名称"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitName();
              }}
            />
          </label>
        </Modal>
      )}

      {dialog?.mode === 'delete' && deleteTarget && (
        <Modal
          title="删除规划任务"
          onClose={() => setDialog(null)}
          footer={
            <>
              <button className="btn" type="button" onClick={() => setDialog(null)}>
                取消
              </button>
              <button
                className="btn btn-danger-ghost"
                type="button"
                onClick={() => {
                  onDelete(deleteTarget.id);
                  setDialog(null);
                }}
              >
                <TrashIcon size={15} />
                删除任务
              </button>
            </>
          }
        >
          <p className="task-delete-text">
            确定删除「<strong>{deleteTarget.name}</strong>」吗？该任务的地点、设置与行程方案将一并删除，无法恢复。
          </p>
        </Modal>
      )}

    </div>
  );
}
