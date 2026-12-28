import { useEffect, useRef, useState } from 'react';
import type { PlanTask } from '../types';
import { nextTaskName } from '../lib/tasks';
import Modal from './Modal';
import { CheckIcon, EditIcon, PlusIcon, TrashIcon } from './Icons';

interface TaskBarProps {
  tasks: PlanTask[];
  activeTaskId: string;
  busy: boolean;
  onSwitch: (id: string) => void;
  onCreate: (name: string, withSample: boolean) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

type Dialog = { mode: 'create' } | { mode: 'rename'; id: string } | { mode: 'delete'; id: string } | null;

export default function TaskBar({
  tasks,
  activeTaskId,
  busy,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
}: TaskBarProps) {
  const active = tasks.find((t) => t.id === activeTaskId) ?? tasks[0];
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

  function openCreate() {
    setName(nextTaskName(tasks));
    setWithSample(false);
    setDialog({ mode: 'create' });
  }

  function openRename() {
    if (!active) return;
    setName(active.name);
    setDialog({ mode: 'rename', id: active.id });
  }

  function submitName() {
    const trimmed = name.trim();
    if (!trimmed || !dialog) return;
    if (dialog.mode === 'create') onCreate(trimmed, withSample);
    else if (dialog.mode === 'rename') onRename(dialog.id, trimmed);
    setDialog(null);
  }

  const deleteTarget = dialog?.mode === 'delete' ? tasks.find((t) => t.id === dialog.id) : null;

  return (
    <>
      <div className="task-bar">
        <select
          className="task-select"
          value={activeTaskId}
          onChange={(e) => onSwitch(e.target.value)}
          disabled={busy || !tasks.length}
          aria-label="切换规划任务"
          title="切换规划任务"
        >
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <button
          className="icon-btn"
          type="button"
          onClick={openCreate}
          disabled={busy}
          title="新建规划任务"
          aria-label="新建规划任务"
        >
          <PlusIcon size={17} />
        </button>
        <button
          className="icon-btn"
          type="button"
          onClick={openRename}
          disabled={busy || !active}
          title="重命名当前任务"
          aria-label="重命名当前任务"
        >
          <EditIcon size={15} />
        </button>
        <button
          className="icon-btn danger"
          type="button"
          onClick={() => active && setDialog({ mode: 'delete', id: active.id })}
          disabled={busy || tasks.length <= 1}
          title={tasks.length <= 1 ? '至少保留一条规划任务' : '删除当前任务'}
          aria-label="删除当前任务"
        >
          <TrashIcon size={15} />
        </button>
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
    </>
  );
}
