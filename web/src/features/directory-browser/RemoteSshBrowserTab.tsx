import {
	FiArrowRight,
	FiArrowUp,
	FiCheck,
	FiFolder,
	FiFolderPlus,
	FiGlobe,
	FiServer,
	FiTag,
	FiTrash2,
	FiX,
} from "react-icons/fi";
import { useT } from "../../i18n";
import { TipButton } from "../../components/HintTip.js";
import { deleteRemoteProfile, requestRemoteTrustHost } from "../../remote-ssh-client";
import { parentOf } from "./directory-path-utils";
import type { useRemoteSshBrowser } from "./use-remote-ssh-browser";

interface RemoteSshBrowserTabProps {
	mode: "folder" | "project";
	projectNameDraft: string;
	setProjectNameDraft: (v: string) => void;
	ssh: ReturnType<typeof useRemoteSshBrowser>;
}

export function RemoteSshBrowserTab({ mode, projectNameDraft, setProjectNameDraft, ssh }: RemoteSshBrowserTabProps) {
	const t = useT();
	const {
		profiles,
		setProfiles,
		sshHost,
		setSshHost,
		sshPort,
		setSshPort,
		sshUser,
		setSshUser,
		sshAuthType,
		setSshAuthType,
		sshPassword,
		setSshPassword,
		sshKeyPath,
		setSshKeyPath,
		localKeys,
		customKeyPathMode,
		setCustomKeyPathMode,
		sshSaveProfile,
		setSshSaveProfile,
		sshProfileName,
		setSshProfileName,
		connecting,
		sshError,
		setSshError,
		trustVerified,
		setTrustVerified,
		trusting,
		setTrusting,
		hostTrustOffer,
		setHostTrustOffer,
		connectionId,
		setConnectionId,
		remoteSystem,
		setRemoteSystem,
		remoteTools,
		setRemoteTools,
		suggestedTools,
		setSuggestedTools,
		installingTool,
		remoteCwd,
		remoteDraft,
		setRemoteDraft,
		remoteItems,
		loadingRemoteDir,
		showRemoteNew,
		setShowRemoteNew,
		remoteNewName,
		setRemoteNewName,
		remoteCreateError,
		setRemoteCreateError,
		remoteUpPath,
		handleConnectAndProbe,
		loadRemoteDir,
		handleInstallTool,
		commitRemote,
		handleCreateRemote,
	} = ssh;

	return (
		<div className="cwd-ssh-container">
			{!connectionId ? (
				<div className="cwd-ssh-form">
					{profiles.length > 0 && (
						<>
							<div className="cwd-ssh-profiles-title">📋 {t("sshSavedProfiles")}</div>
							{profiles.map((p) => (
								<div
									key={p.name}
									className="cwd-ssh-profile-card"
									onClick={() => {
										setSshHost(p.host);
										setSshPort(String(p.port));
										setSshUser(p.username);
										setSshAuthType(p.authType);
										if (p.privateKeyPath) setSshKeyPath(p.privateKeyPath);
										void handleConnectAndProbe({
											host: p.host,
											port: p.port,
											username: p.username,
											profileName: p.name,
											auth:
												p.authType === "password"
													? { type: "password", password: "" }
													: p.authType === "key"
														? { type: "key", privateKeyPath: p.privateKeyPath }
														: { type: "agent" },
										});
									}}
								>
									<div className="cwd-ssh-profile-meta">
										<span className="cwd-ssh-profile-name">
											<FiServer style={{ marginRight: "4px" }} />
											{p.name}
										</span>
										<span className="cwd-ssh-profile-addr">
											{p.username}@{p.host}:{p.port}
										</span>
									</div>
									<button
										type="button"
										className="cwd-ssh-profile-del"
										title={t("delete")}
										onClick={(e) => {
											e.stopPropagation();
											if (confirm(t("sshDeleteProfileConfirm"))) {
												deleteRemoteProfile(p.name);
												setProfiles((prev) => prev.filter((item) => item.name !== p.name));
											}
										}}
									>
										<FiTrash2 />
									</button>
								</div>
							))}
						</>
					)}

					<div className="cwd-ssh-row" style={{ marginTop: "4px" }}>
						<label>{t("sshHost")}:</label>
						<input
							className="cwd-ssh-input"
							value={sshHost}
							placeholder="192.168.1.100"
							onChange={(e) => setSshHost(e.target.value)}
						/>
						<label style={{ width: "32px", textAlign: "right" }}>{t("sshPort")}:</label>
						<input
							className="cwd-ssh-input"
							style={{ width: "45px", flex: "none" }}
							value={sshPort}
							onChange={(e) => setSshPort(e.target.value)}
						/>
					</div>

					<div className="cwd-ssh-row">
						<label>{t("sshUser")}:</label>
						<input
							className="cwd-ssh-input"
							value={sshUser}
							placeholder="root / ubuntu"
							onChange={(e) => setSshUser(e.target.value)}
						/>
					</div>

					<div className="cwd-ssh-row">
						<label>{t("sshAuthType")}:</label>
						<select
							className="cwd-ssh-select"
							value={sshAuthType}
							onChange={(e) => setSshAuthType(e.target.value as any)}
						>
							<option value="password">{t("sshPassword")}</option>
							<option value="key">{t("sshKeyPath")}</option>
							<option value="agent">{t("sshAgent")}</option>
						</select>
					</div>

					{sshAuthType === "password" && (
						<div className="cwd-ssh-row">
							<label>{t("sshPassword")}:</label>
							<input
								type="password"
								className="cwd-ssh-input"
								value={sshPassword}
								placeholder="••••••••"
								onChange={(e) => setSshPassword(e.target.value)}
							/>
						</div>
					)}

					{sshAuthType === "key" && (
						<>
							{localKeys.length > 0 ? (
								<>
									<div className="cwd-ssh-row">
										<label>{t("sshKeyPath")}:</label>
										<select
											className="cwd-ssh-select"
											value={
												customKeyPathMode || (sshKeyPath && !localKeys.includes(sshKeyPath)) ? "__custom__" : sshKeyPath
											}
											onChange={(e) => {
												const val = e.target.value;
												if (val === "__custom__") {
													setCustomKeyPathMode(true);
												} else {
													setCustomKeyPathMode(false);
													setSshKeyPath(val);
												}
											}}
										>
											{localKeys.map((k) => (
												<option key={k} value={k}>
													{k}
												</option>
											))}
											<option value="__custom__">{t("sshKeyCustom")}</option>
										</select>
									</div>
									{(customKeyPathMode || (sshKeyPath && !localKeys.includes(sshKeyPath))) && (
										<div className="cwd-ssh-row">
											<label />
											<input
												className="cwd-ssh-input"
												value={sshKeyPath}
												placeholder="~/.ssh/id_ed25519"
												onChange={(e) => setSshKeyPath(e.target.value)}
											/>
										</div>
									)}
								</>
							) : (
								<div className="cwd-ssh-row">
									<label>{t("sshKeyPath")}:</label>
									<input
										className="cwd-ssh-input"
										value={sshKeyPath}
										placeholder="~/.ssh/id_ed25519"
										onChange={(e) => setSshKeyPath(e.target.value)}
									/>
								</div>
							)}
						</>
					)}

					<div className="cwd-ssh-row" style={{ fontSize: "11px", color: "var(--text-dim)" }}>
						<label style={{ width: "auto" }}>
							<input
								type="checkbox"
								checked={sshSaveProfile}
								onChange={(e) => setSshSaveProfile(e.target.checked)}
								style={{ marginRight: "4px" }}
							/>
							{t("sshSaveProfile")}
						</label>
					</div>

					{sshSaveProfile && (
						<div className="cwd-ssh-row">
							<label>{t("sshProfileName")}:</label>
							<input
								className="cwd-ssh-input"
								value={sshProfileName}
								placeholder="my-server"
								onChange={(e) => setSshProfileName(e.target.value)}
							/>
						</div>
					)}

					{hostTrustOffer && (
						<div style={{ border: "1px solid #d97706", borderRadius: "8px", padding: "8px", marginTop: "6px" }}>
							<div style={{ fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>
								{hostTrustOffer.status === "changed"
									? t("directoryBrowser.hostKeyChanged")
									: t("directoryBrowser.newHostKey")}
							</div>
							<div style={{ fontSize: "11px", wordBreak: "break-all", marginBottom: "4px" }}>
								{hostTrustOffer.host}:{hostTrustOffer.port} {hostTrustOffer.algorithm} {hostTrustOffer.fingerprint}
							</div>
							<div style={{ fontSize: "11px", color: "var(--text-dim)", marginBottom: "6px" }}>
								{t("directoryBrowser.fingerprintHint")}
							</div>
							<label style={{ fontSize: "11px", display: "flex", gap: "6px", marginBottom: "6px" }}>
								<input type="checkbox" checked={trustVerified} onChange={(e) => setTrustVerified(e.target.checked)} />
								<span>{t("directoryBrowser.fingerprintVerified")}</span>
							</label>
							<div style={{ display: "flex", gap: "8px" }}>
								<button
									type="button"
									className="cwd-choose-btn primary"
									disabled={!trustVerified || trusting}
									onClick={async () => {
										setTrusting(true);
										const r = await requestRemoteTrustHost(
											{
												host: hostTrustOffer.host,
												port: hostTrustOffer.port,
												fingerprint: hostTrustOffer.fingerprint,
												replace: hostTrustOffer.status === "changed",
											},
											t,
										);
										setTrusting(false);
										if (!r.ok) {
											setSshError(r.error || t("directoryBrowser.trustFailed"));
											return;
										}
										setHostTrustOffer(null);
										void handleConnectAndProbe();
									}}
								>
									{t("directoryBrowser.trustAndRetry")}
								</button>
								<button
									type="button"
									className="cwd-choose-btn"
									onClick={() => {
										setHostTrustOffer(null);
										setTrustVerified(false);
									}}
								>
									{t("cancel")}
								</button>
							</div>
						</div>
					)}
					{sshError && <div style={{ color: "var(--red)", fontSize: "11px", padding: "2px 0" }}>⚠️ {sshError}</div>}

					<button
						type="button"
						className="cwd-choose-btn primary"
						style={{ marginTop: "4px" }}
						disabled={connecting}
						onClick={() => void handleConnectAndProbe()}
					>
						{connecting ? t("sshConnecting") : t("sshConnectAndProbe")}
					</button>
				</div>
			) : (
				<>
					<div className="cwd-ssh-probe-box">
						<div className="cwd-ssh-probe-header">
							<span>
								🌐 {sshUser}@{sshHost} ({remoteSystem?.os} {remoteSystem?.arch})
							</span>
							<button
								type="button"
								className="cwd-ssh-profile-del"
								onClick={() => {
									setConnectionId(null);
									setRemoteSystem(null);
									setRemoteTools(null);
								}}
							>
								{t("sshDisconnect")}
							</button>
						</div>

						<div style={{ display: "flex", gap: "6px", flexWrap: "wrap", fontSize: "10px" }}>
							<span className={`cwd-ssh-tool-badge ${remoteTools?.git.installed ? "ok" : "missing"}`}>
								Git: {remoteTools?.git.installed ? "✓" : "✗"}
							</span>
							<span className={`cwd-ssh-tool-badge ${remoteTools?.node.installed ? "ok" : "missing"}`}>
								Node: {remoteTools?.node.installed ? "✓" : "✗"}
							</span>
							<span className={`cwd-ssh-tool-badge ${remoteTools?.bash.installed ? "ok" : "missing"}`}>
								Bash: {remoteTools?.bash.installed ? "✓" : "✗"}
							</span>
						</div>

						{suggestedTools.length > 0 && (
							<div className="cwd-ssh-install-box">
								<div>⚠️ {t("directoryBrowser.remoteToolsMissing")}</div>
								<div style={{ display: "flex", gap: "6px", marginTop: "2px" }}>
									<button
										type="button"
										className="cwd-choose-btn primary"
										disabled={installingTool}
										onClick={() => void handleInstallTool(suggestedTools[0])}
									>
										{installingTool ? t("sshInstalling") : `⚡ ${t("sshInstallTool")} ${suggestedTools[0]}`}
									</button>
									<button type="button" className="cwd-choose-btn" onClick={() => setSuggestedTools([])}>
										{t("sshSkipAndBrowse")}
									</button>
								</div>
							</div>
						)}
					</div>

					<div className="cwd-picker-head">
						<span className="cwd-picker-title" title={remoteCwd}>
							<FiGlobe />
							<span>{remoteCwd}</span>
						</span>
					</div>
					<div className="cwd-toolbar" role="toolbar" aria-label={t("workspaceModeRemote")}>
						<TipButton
							className="cwd-jump tool-up"
							tip={
								remoteCwd === "/"
									? `${t("cwdGoUp")} · ${t("directoryBrowser.alreadyAtTop")}`
									: `${t("cwdGoUp")} · ${parentOf(remoteCwd) || "/"}`
							}
							aria-disabled={remoteCwd === "/" || loadingRemoteDir}
							onClick={() => {
								if (loadingRemoteDir) return;
								const parent = parentOf(remoteCwd);
								if (parent && connectionId) void loadRemoteDir(connectionId, parent);
							}}
						>
							<FiArrowUp />
						</TipButton>
						<TipButton
							className={`cwd-jump tool-new ${showRemoteNew ? "active" : ""}`}
							tip={showRemoteNew ? t("cwdCancel") : t("cwdNewFolder")}
							onClick={() => setShowRemoteNew((v) => !v)}
						>
							<FiFolderPlus />
						</TipButton>
						<span className="cwd-toolbar-spacer" />
					</div>

					<div className="cwd-picker-row">
						<input
							className="status-cwd-input cwd-picker-input"
							value={remoteDraft}
							placeholder={t("enterPath")}
							spellCheck={false}
							onChange={(e) => setRemoteDraft(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && connectionId) {
									void loadRemoteDir(connectionId, remoteDraft);
								}
							}}
						/>
						{remoteDraft.trim() && remoteDraft.trim() !== remoteCwd && connectionId && (
							<TipButton
								className="cwd-jump tool-enter"
								tip={`${t("cwdEnter")} · ${remoteDraft.trim()}`}
								onClick={() => void loadRemoteDir(connectionId, remoteDraft)}
							>
								<FiArrowRight />
							</TipButton>
						)}
						<TipButton
							className="cwd-jump primary tool-pick"
							tip={`${t("sshOpenRemoteWorkspace")} · ${remoteDraft.trim() || remoteCwd}`}
							onClick={() => commitRemote(remoteDraft.trim() || remoteCwd)}
						>
							<FiCheck />
						</TipButton>
					</div>
					{mode === "project" && (
						<div className="cwd-picker-row cwd-project-name-row">
							<FiTag className="cwd-project-name-icon" aria-hidden="true" />
							<input
								className="status-cwd-input cwd-picker-input"
								value={projectNameDraft}
								placeholder={t("projectNamePlaceholder")}
								spellCheck={false}
								onChange={(e) => setProjectNameDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && !e.nativeEvent.isComposing) {
										e.preventDefault();
										commitRemote(remoteDraft.trim() || remoteCwd);
									}
								}}
							/>
						</div>
					)}

					<div className="cwd-list">
						{!loadingRemoteDir && remoteUpPath && (
							<div key=".." className="cwd-item">
								<button
									type="button"
									className="cwd-enter"
									title={`${t("cwdGoUp")} · ${remoteUpPath}`}
									onClick={() => {
										if (connectionId) void loadRemoteDir(connectionId, remoteUpPath);
									}}
								>
									<FiFolder />
									<span className="cwd-name">..</span>
								</button>
							</div>
						)}
						{loadingRemoteDir ? (
							<div className="cwd-empty">{t("directoryBrowser.loadingRemoteDir")}</div>
						) : remoteItems.length === 0 ? (
							<div className="cwd-empty">{t("cwdEmpty")}</div>
						) : (
							remoteItems.map((item) => (
								<div key={item.path} className="cwd-item">
									<button
										type="button"
										className="cwd-enter"
										title={`${item.type === "dir" ? t("cwdEnter") : ""} ${item.path}`}
										onClick={() => {
											if (item.type === "dir" && connectionId) {
												void loadRemoteDir(connectionId, item.path);
											}
										}}
									>
										{item.type === "dir" ? <FiFolder /> : <span>📄</span>}
										<span className="cwd-name">{item.name}</span>
									</button>
									{item.type === "dir" && (
										<TipButton
											className="cwd-jump tool-choose"
											tip={`${t("cwdChoose")} · ${item.path}`}
											onClick={() => commitRemote(item.path)}
										>
											<FiCheck />
										</TipButton>
									)}
								</div>
							))
						)}
					</div>
					{connectionId && showRemoteNew && (
						<div className="cwd-picker-foot">
							<div className="cwd-newrow">
								<input
									value={remoteNewName}
									autoFocus
									spellCheck={false}
									placeholder={t("cwdNewName")}
									onChange={(e) => {
										setRemoteNewName(e.target.value);
										if (remoteCreateError) setRemoteCreateError(null);
									}}
									onKeyDown={(e) => {
										if (e.key === "Enter" && !e.nativeEvent.isComposing) {
											e.preventDefault();
											handleCreateRemote();
										} else if (e.key === "Escape") {
											e.stopPropagation();
											setShowRemoteNew(false);
											setRemoteNewName("");
											setRemoteCreateError(null);
										}
									}}
								/>
								<TipButton className="cwd-jump primary" tip={t("cwdCreate")} onClick={handleCreateRemote}>
									<FiCheck />
								</TipButton>
								<TipButton
									className="cwd-jump"
									tip={t("cwdCancel")}
									onClick={() => {
										setShowRemoteNew(false);
										setRemoteNewName("");
										setRemoteCreateError(null);
									}}
								>
									<FiX />
								</TipButton>
							</div>
							{remoteCreateError && (
								<div
									className="project-picker-error"
									style={{ color: "var(--red)", fontSize: "11px", marginTop: "4px" }}
								>
									{remoteCreateError}
								</div>
							)}
						</div>
					)}
				</>
			)}
		</div>
	);
}
