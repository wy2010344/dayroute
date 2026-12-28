import { useState } from 'react';
import type { ProviderConfig, ProviderId } from '../types';
import Modal from './Modal';
import { CheckIcon, InfoIcon } from './Icons';

interface SettingsModalProps {
  providerId: ProviderId;
  config: ProviderConfig;
  onClose: () => void;
  onSave: (providerId: ProviderId, config: ProviderConfig) => void;
  onClearCache: () => void;
}

const PROVIDERS: Array<{ id: ProviderId; name: string; desc: string }> = [
  {
    id: 'offline',
    name: '离线估算',
    desc: '无需任何 Key。用直线距离 × 绕行系数 ÷ 平均速度估算步行/骑行时长，地图为示意画布。',
  },
  {
    id: 'amap',
    name: '高德地图',
    desc: '真实底图 + 步行/骑行路线与时长。需要「Web 端（JS API）」Key 与安全密钥，并配置域名白名单。',
  },
  {
    id: 'baidu',
    name: '百度地图',
    desc: '真实底图 + 步行/骑行路线与时长。需要浏览器端 AK，并在控制台配置 Referer 白名单。',
  },
  {
    id: 'tencent',
    name: '腾讯地图',
    desc: '真实底图 + 步行/骑行路线与时长。需要开启 WebServiceAPI 的 Key，并配置域名白名单。',
  },
];

export default function SettingsModal({
  providerId,
  config,
  onClose,
  onSave,
  onClearCache,
}: SettingsModalProps) {
  const [pid, setPid] = useState<ProviderId>(providerId);
  const [amapKey, setAmapKey] = useState(config.amapKey);
  const [amapSecurity, setAmapSecurity] = useState(config.amapSecurityCode);
  const [baiduAk, setBaiduAk] = useState(config.baiduAk);
  const [tencentKey, setTencentKey] = useState(config.tencentKey);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const origin = typeof location !== 'undefined' ? location.origin : '';

  function copyOrigin() {
    if (!origin) return;
    navigator.clipboard
      ?.writeText(origin)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {
        /* ignore */
      });
  }

  function save() {
    if (pid === 'amap') {
      if (!amapKey.trim()) {
        setError('使用高德地图需要填写 JS API Key');
        return;
      }
      if (!amapSecurity.trim()) {
        setError('高德 JS API 2.0 需要同时填写安全密钥（securityJsCode）');
        return;
      }
    }
    if (pid === 'baidu' && !baiduAk.trim()) {
      setError('使用百度地图需要填写浏览器端 AK');
      return;
    }
    if (pid === 'tencent' && !tencentKey.trim()) {
      setError('使用腾讯地图需要填写 JS API GL Key');
      return;
    }
    onSave(pid, {
      amapKey: amapKey.trim(),
      amapSecurityCode: amapSecurity.trim(),
      baiduAk: baiduAk.trim(),
      tencentKey: tencentKey.trim(),
    });
  }

  return (
    <Modal
      title="设置"
      subtitle="地图与路线数据源。所有配置只保存在本机浏览器，不会上传。"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-sm" onClick={onClearCache} type="button">
            清除路线缓存
          </button>
          <span className="grow" />
          <button className="btn" onClick={onClose} type="button">
            取消
          </button>
          <button className="btn btn-primary" onClick={save} type="button">
            <CheckIcon size={15} />
            保存并应用
          </button>
        </>
      }
    >
      <div className="provider-options">
        {PROVIDERS.map((p) => (
          <label key={p.id} className={`provider-option${pid === p.id ? ' is-active' : ''}`}>
            <input
              type="radio"
              name="provider"
              checked={pid === p.id}
              onChange={() => {
                setPid(p.id);
                setError(null);
              }}
            />
            <span>
              <strong>{p.name}</strong>
              <em>{p.desc}</em>
            </span>
          </label>
        ))}
      </div>

      {pid === 'amap' && (
        <div className="settings-fields">
          <label className="field">
            <span className="field-label">高德 JS API Key（Web 端）</span>
            <input
              type="password"
              autoComplete="off"
              value={amapKey}
              placeholder="例如：a1b2c3..."
              onChange={(e) => {
                setAmapKey(e.target.value);
                setError(null);
              }}
            />
          </label>
          <label className="field">
            <span className="field-label">安全密钥 securityJsCode</span>
            <input
              type="password"
              autoComplete="off"
              value={amapSecurity}
              placeholder="高德控制台生成的安全密钥"
              onChange={(e) => {
                setAmapSecurity(e.target.value);
                setError(null);
              }}
            />
          </label>
          <div className="settings-tip">
            <InfoIcon size={15} />
            <div>
              <p>
                在高德开放平台创建「Web 端（JS API）」类型的 Key，并把当前域名加入白名单：
                <code>{origin}</code>
                <button className="link-btn" type="button" onClick={copyOrigin}>
                  {copied ? '已复制' : '复制'}
                </button>
              </p>
              <p>
                注意：不要使用「Web 服务」类型的 Key，它不能安全地放在前端。修改后页面会重新加载以切换 SDK。
              </p>
            </div>
          </div>
        </div>
      )}

      {pid === 'baidu' && (
        <div className="settings-fields">
          <label className="field">
            <span className="field-label">百度地图浏览器端 AK</span>
            <input
              type="password"
              autoComplete="off"
              value={baiduAk}
              placeholder="百度地图开放平台 → 浏览器端"
              onChange={(e) => {
                setBaiduAk(e.target.value);
                setError(null);
              }}
            />
          </label>
          <div className="settings-tip">
            <InfoIcon size={15} />
            <div>
              <p>
                在百度地图开放平台创建「浏览器端」应用，并把 Referer 白名单配置为当前域名：
                <code>{origin}</code>
                <button className="link-btn" type="button" onClick={copyOrigin}>
                  {copied ? '已复制' : '复制'}
                </button>
              </p>
              <p>修改后页面会重新加载以切换 SDK。</p>
            </div>
          </div>
        </div>
      )}

      {pid === 'tencent' && (
        <div className="settings-fields">
          <label className="field">
            <span className="field-label">腾讯地图 Key（JS API GL）</span>
            <input
              type="password"
              autoComplete="off"
              value={tencentKey}
              placeholder="腾讯位置服务控制台 → 应用管理 → Key"
              onChange={(e) => {
                setTencentKey(e.target.value);
                setError(null);
              }}
            />
          </label>
          <div className="settings-tip">
            <InfoIcon size={15} />
            <div>
              <p>
                在腾讯位置服务控制台创建 Key，勾选「WebServiceAPI」并在 Key 设置中配置域名白名单：
                <code>{origin}</code>
                <button className="link-btn" type="button" onClick={copyOrigin}>
                  {copied ? '已复制' : '复制'}
                </button>
              </p>
              <p>
                服务类附加库需要 WebServiceAPI 权限与域名白名单，代码已自动带上 libraries=service。修改后页面会重新加载以切换
                SDK。
              </p>
            </div>
          </div>
        </div>
      )}

      {pid === 'offline' && (
        <div className="settings-tip">
          <InfoIcon size={15} />
          <div>
            <p>
              离线估算适合先验证时间窗、多天拆分和超时重排逻辑，也是 GitHub Pages 上的默认模式。配置高德、百度或腾讯
              Key 后即可使用真实地图与路线，多家数据源可随时平替切换。
            </p>
          </div>
        </div>
      )}

      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}
