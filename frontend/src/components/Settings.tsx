import { useEffect, useState } from 'react'
import type { AppConfig } from '../state/store'
import './settings.css'

type Props = {
  config: Partial<AppConfig>
  onSave: (patch: Partial<AppConfig>) => Promise<void>
  onReconnect: () => void
}

export default function Settings({ config, onSave, onReconnect }: Props) {
  const [displayName, setDisplayName] = useState(config.displayName || '')
  const [userName, setUserName] = useState(config.userName || config.displayName || '')
  const [userPin, setUserPin] = useState(config.userPin || '0000')
  const [deviceName, setDeviceName] = useState(config.deviceName || '')
  const [roomPin, setRoomPin] = useState(config.roomPin || 'lanportal')
  const [manualHost, setManualHost] = useState(config.manualHost || '')
  const [manualPort, setManualPort] = useState(String(config.manualPort || 8787))
  const [receivePolicy, setReceivePolicy] = useState<'confirm' | 'silent'>(config.receivePolicy || 'confirm')
  const [saveDir, setSaveDir] = useState(config.saveDir || '')
  const [openAtLogin, setOpenAtLogin] = useState(!!config.openAtLogin)
  const [updateBaseUrl, setUpdateBaseUrl] = useState(config.updateBaseUrl || 'http://127.0.0.1:8090')
  const [autoCheckUpdate, setAutoCheckUpdate] = useState(config.autoCheckUpdate !== false)
  const [silentUpdate, setSilentUpdate] = useState(config.silentUpdate !== false)
  const [uiPillSize, setUiPillSize] = useState<'s' | 'm' | 'l'>(config.uiPillSize || 'm')
  const [uiOpacity, setUiOpacity] = useState(String(config.uiOpacity ?? 0.92))
  const [uiAccent, setUiAccent] = useState<'teal' | 'blue' | 'mono'>(config.uiAccent || 'teal')
  const [groupName, setGroupName] = useState('')
  const [joinGroupId, setJoinGroupId] = useState('')
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState('')
  const [updateMsg, setUpdateMsg] = useState('')
  const [checking, setChecking] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadPercent, setDownloadPercent] = useState(0)
  const [setupUrl, setSetupUrl] = useState<string | null>(null)

  useEffect(() => {
    void window.lanportal.getVersion().then(setVersion)
  }, [])

  useEffect(() => {
    return window.lanportal.onEvent((raw) => {
      const evt = raw as Record<string, unknown>
      if (evt.type === 'update_progress') {
        setDownloadPercent(Number(evt.percent) || 0)
      }
    })
  }, [])

  return (
    <div className="settings">
      <section className="settings-group">
        <div className="settings-group-title">身份</div>
        <label>
          用户名（多人共用此名+PIN 绑定为同一人）
          <input value={userName} onChange={(e) => setUserName(e.target.value)} placeholder="例如 Alice" />
        </label>
        <label>
          个人 PIN
          <input
            type="password"
            value={userPin}
            onChange={(e) => setUserPin(e.target.value)}
            placeholder="短密码，用于多设备绑定"
          />
        </label>
        <label>
          本机设备名
          <input value={deviceName} onChange={(e) => setDeviceName(e.target.value)} placeholder="例如 办公室 PC" />
        </label>
        <label>
          显示名称
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
      </section>

      <section className="settings-group">
        <div className="settings-group-title">连接</div>
        <label>
          房间口令（与服务器 LANPORTAL_ROOM_PIN 一致）
          <input value={roomPin} onChange={(e) => setRoomPin(e.target.value)} />
        </label>
        <label>
          手动服务器 IP（可选，优先于 UDP 发现）
          <input
            value={manualHost}
            onChange={(e) => setManualHost(e.target.value)}
            placeholder="例如 192.168.1.10"
          />
        </label>
        <label>
          端口
          <input value={manualPort} onChange={(e) => setManualPort(e.target.value)} />
        </label>
      </section>

      <section className="settings-group">
        <div className="settings-group-title">群组</div>
        <label>
          创建群组
          <div className="save-dir-row">
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="群组名称" />
            <button
              type="button"
              className="ghost"
              onClick={() => {
                const n = groupName.trim()
                if (!n) return
                void window.lanportal.createGroup(n)
                setGroupName('')
              }}
            >
              创建
            </button>
          </div>
        </label>
        <label>
          加入群组（填写 groupId）
          <div className="save-dir-row">
            <input value={joinGroupId} onChange={(e) => setJoinGroupId(e.target.value)} placeholder="群组 ID" />
            <button
              type="button"
              className="ghost"
              onClick={() => {
                const id = joinGroupId.trim()
                if (!id) return
                void window.lanportal.joinGroup(id)
                setJoinGroupId('')
              }}
            >
              加入
            </button>
          </div>
        </label>
      </section>

      <section className="settings-group">
        <div className="settings-group-title">外观</div>
        <label>
          贴边胶囊大小
          <select value={uiPillSize} onChange={(e) => setUiPillSize(e.target.value as 's' | 'm' | 'l')}>
            <option value="s">小</option>
            <option value="m">中</option>
            <option value="l">大</option>
          </select>
        </label>
        <label>
          胶囊不透明度（0.55–1）
          <input
            type="number"
            min={0.55}
            max={1}
            step={0.01}
            value={uiOpacity}
            onChange={(e) => setUiOpacity(e.target.value)}
          />
        </label>
        <label>
          强调色
          <select
            value={uiAccent}
            onChange={(e) => setUiAccent(e.target.value as 'teal' | 'blue' | 'mono')}
          >
            <option value="teal">青绿</option>
            <option value="blue">系统蓝</option>
            <option value="mono">中性灰</option>
          </select>
        </label>
      </section>

      <section className="settings-group">
        <div className="settings-group-title">文件</div>
        <label>
          文件保存文件夹
          <div className="save-dir-row">
            <input
              value={saveDir}
              onChange={(e) => setSaveDir(e.target.value)}
              placeholder="默认：AppData/LanPortal/received"
            />
            <button
              type="button"
              className="ghost"
              onClick={async () => {
                const picked = await window.lanportal.pickSaveDir()
                if (picked) setSaveDir(picked)
              }}
            >
              浏览
            </button>
          </div>
        </label>
        <label>
          接收文件方式
          <select
            value={receivePolicy}
            onChange={(e) => setReceivePolicy(e.target.value as 'confirm' | 'silent')}
          >
            <option value="confirm">批量确认后下载</option>
            <option value="silent">直接下载（静默接收）</option>
          </select>
        </label>
      </section>

      <section className="settings-group">
        <div className="settings-group-title">启动</div>
        <label className="check">
          <input type="checkbox" checked={openAtLogin} onChange={(e) => setOpenAtLogin(e.target.checked)} />
          开机自启
        </label>
        <div className="row" style={{ marginTop: 0 }}>
          <button type="button" className="ghost" onClick={() => void window.lanportal.resetBallPosition()}>
            找回悬浮胶囊
          </button>
        </div>
      </section>

      <section className="settings-group">
        <div className="settings-group-title">版本与更新</div>
        <p className="update-version">当前版本 {version || '—'}</p>
        <label>
          更新服务地址
          <input
            value={updateBaseUrl}
            onChange={(e) => setUpdateBaseUrl(e.target.value)}
            placeholder="http://192.168.1.10:8090"
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={autoCheckUpdate}
            onChange={(e) => setAutoCheckUpdate(e.target.checked)}
          />
          启动后自动检查更新
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={silentUpdate}
            onChange={(e) => setSilentUpdate(e.target.checked)}
          />
          静默安装更新（无需逐步点安装向导）
        </label>
        <div className="row" style={{ marginTop: 0 }}>
          <button
            type="button"
            className="ghost"
            disabled={checking || downloading}
            onClick={async () => {
              setChecking(true)
              setUpdateMsg('')
              setSetupUrl(null)
              setDownloadPercent(0)
              try {
                const result = await window.lanportal.checkForUpdates(
                  updateBaseUrl.trim() || 'http://127.0.0.1:8090',
                )
                if (!result.ok) {
                  setUpdateMsg(`检查失败：${result.error || '未知错误'}`)
                  return
                }
                if (result.updateAvailable) {
                  setUpdateMsg(
                    `发现新版本 ${result.latestVersion}${result.notes ? `：${result.notes}` : ''}`,
                  )
                  setSetupUrl(result.setupUrl || null)
                  if (!result.setupUrl) {
                    setUpdateMsg((m) => `${m}\n远端未提供安装包地址`)
                  }
                } else {
                  setUpdateMsg(`已是最新（${result.currentVersion}）`)
                }
              } finally {
                setChecking(false)
              }
            }}
          >
            {checking ? '检查中…' : '检查更新'}
          </button>
          {setupUrl ? (
            <button
              type="button"
              disabled={downloading}
              onClick={async () => {
                setDownloading(true)
                setDownloadPercent(0)
                setUpdateMsg(silentUpdate ? '正在下载并静默安装…' : '正在下载安装包…')
                try {
                  const result = await window.lanportal.downloadUpdate(setupUrl)
                  if (!result.ok) {
                    setUpdateMsg(`更新失败：${result.error || '未知错误'}`)
                    return
                  }
                  setUpdateMsg(
                    silentUpdate
                      ? '已启动静默安装，应用即将退出并自动完成更新'
                      : '下载完成，正在打开安装程序…应用即将退出',
                  )
                } finally {
                  setDownloading(false)
                }
              }}
            >
              {downloading ? `下载中 ${downloadPercent}%` : silentUpdate ? '一键更新' : '立即更新'}
            </button>
          ) : null}
        </div>
        {downloading ? (
          <div className="update-progress" aria-valuenow={downloadPercent}>
            <div className="update-progress-bar" style={{ width: `${downloadPercent}%` }} />
          </div>
        ) : null}
        {updateMsg ? <p className="update-msg">{updateMsg}</p> : null}
      </section>

      <div className="settings-actions">
        <button
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            try {
              const opacity = Number(uiOpacity)
              await onSave({
                displayName,
                userName: userName.trim() || displayName,
                userPin: userPin || '0000',
                deviceName: deviceName.trim(),
                roomPin: roomPin.trim() || 'lanportal',
                manualHost: manualHost.trim(),
                manualPort: Number(manualPort) || 8787,
                receivePolicy,
                saveDir: saveDir.trim(),
                openAtLogin,
                updateBaseUrl: updateBaseUrl.trim() || 'http://127.0.0.1:8090',
                autoCheckUpdate,
                silentUpdate,
                uiPillSize,
                uiOpacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.55, opacity)) : 0.92,
                uiAccent,
              })
            } finally {
              setSaving(false)
            }
          }}
        >
          保存并重连
        </button>
        <button className="ghost" onClick={onReconnect}>
          仅重连
        </button>
      </div>
    </div>
  )
}
