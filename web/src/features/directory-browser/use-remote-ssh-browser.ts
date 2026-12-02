import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { requestJson } from "../../api-client";
import { appSend } from "../../app-globals";
import {
	formatRemoteWorkspaceUri,
	isRemoteWorkspaceUri,
	parseRemoteWorkspaceUri,
	requestRemoteInstallTools,
	requestRemoteListDir,
	requestRemoteProbe,
	requestRemoteProfilesWithKeys,
} from "../../remote-ssh-client";
import type {
	RemoteSshDirItem,
	RemoteSshHostTrustOffer,
	RemoteSshProfileSummary,
	RemoteSshSystemInfo,
	RemoteSshToolsInfo,
} from "../../types";
import { isValidProjectName, parentOf } from "./directory-path-utils";

interface UseRemoteSshBrowserParams {
	activeTab: "local" | "remote";
	currentCwd: string;
	mode: "folder" | "project";
	customProjectName: string | undefined;
	onSelectDirectory: (path: string, name?: string) => void;
	onCreateProject?: (path: string, name?: string) => void;
	onClose: () => void;
}

/**
 * 管理远程 SSH 工作区连接、主机指纹信任、远端目录浏览及新建目录逻辑。
 */
export function useRemoteSshBrowser({
	activeTab,
	currentCwd,
	mode,
	customProjectName,
	onSelectDirectory,
	onCreateProject,
	onClose,
}: UseRemoteSshBrowserParams) {
	const t = useT();
	const [profiles, setProfiles] = useState<RemoteSshProfileSummary[]>([]);
	const [sshHost, setSshHost] = useState("");
	const [sshPort, setSshPort] = useState("22");
	const [sshUser, setSshUser] = useState("");
	const [sshAuthType, setSshAuthType] = useState<"password" | "key" | "agent">("password");
	const [sshPassword, setSshPassword] = useState("");
	const [sshKeyPath, setSshKeyPath] = useState("");
	const [localKeys, setLocalKeys] = useState<string[]>([]);
	const [customKeyPathMode, setCustomKeyPathMode] = useState(false);
	const [sshSaveProfile, setSshSaveProfile] = useState(true);
	const [sshProfileName, setSshProfileName] = useState("");

	const [connecting, setConnecting] = useState(false);
	const [sshError, setSshError] = useState<string | null>(null);
	const [trustVerified, setTrustVerified] = useState(false);
	const [trusting, setTrusting] = useState(false);
	const [hostTrustOffer, setHostTrustOffer] = useState<RemoteSshHostTrustOffer | null>(null);
	const [connectionId, setConnectionId] = useState<string | null>(null);
	const [remoteSystem, setRemoteSystem] = useState<RemoteSshSystemInfo | null>(null);
	const [remoteTools, setRemoteTools] = useState<RemoteSshToolsInfo | null>(null);
	const [suggestedTools, setSuggestedTools] = useState<string[]>([]);
	const [installingTool, setInstallingTool] = useState(false);

	const [remoteCwd, setRemoteCwd] = useState("/");
	const [remoteDraft, setRemoteDraft] = useState("/");
	const [remoteItems, setRemoteItems] = useState<RemoteSshDirItem[]>([]);
	const [loadingRemoteDir, setLoadingRemoteDir] = useState(false);
	const [showRemoteNew, setShowRemoteNew] = useState(false);
	const [remoteNewName, setRemoteNewName] = useState("");
	const [remoteCreateError, setRemoteCreateError] = useState<string | null>(null);

	useEffect(() => {
		if (!isRemoteWorkspaceUri(currentCwd)) return;
		const parsed = parseRemoteWorkspaceUri(currentCwd);
		if (parsed) {
			setSshHost(parsed.host);
			setSshPort(String(parsed.port));
			setSshUser(parsed.username);
			setRemoteCwd(parsed.remotePath);
			setRemoteDraft(parsed.remotePath);
		}
	}, [currentCwd]);

	const loadRemoteDir = async (connId: string, dirPath: string) => {
		setLoadingRemoteDir(true);
		setSshError(null);
		const res = await requestRemoteListDir(connId, t, dirPath);
		setLoadingRemoteDir(false);

		if (res.ok) {
			setRemoteCwd(res.path);
			setRemoteDraft(res.path);
			setRemoteItems(res.items);
		} else {
			setSshError(res.error || t("directoryBrowser.readDirFailed"));
		}
	};

	const handleConnectAndProbe = async (overrideParams?: {
		host: string;
		port: number;
		username: string;
		auth: any;
		profileName?: string;
	}) => {
		const host = (overrideParams?.host ?? sshHost).trim();
		const port = overrideParams?.port ?? (parseInt(sshPort, 10) || 22);
		const user = (overrideParams?.username ?? sshUser).trim();

		if (!host || !user) {
			setSshError(t("directoryBrowser.missingHost"));
			return;
		}

		setConnecting(true);
		setSshError(null);

		const auth =
			overrideParams?.auth ??
			(sshAuthType === "password"
				? { type: "password" as const, password: sshPassword }
				: sshAuthType === "key"
					? { type: "key" as const, privateKeyPath: sshKeyPath }
					: { type: "agent" as const });

		const res = await requestRemoteProbe(
			{
				host,
				port,
				username: user,
				auth,
				saveProfile: sshSaveProfile,
				profileName: overrideParams?.profileName || sshProfileName.trim() || undefined,
			},
			t,
		);

		setConnecting(false);

		if (!res.ok || !res.connectionId) {
			setHostTrustOffer((res as any).hostTrust ?? null);
			setTrustVerified(false);
			setSshError(res.error || t("directoryBrowser.connectFailed"));
			return;
		}

		setConnectionId(res.connectionId);
		if (res.profileSaveError) setSshError(res.profileSaveError);
		setRemoteSystem(res.system ?? null);
		setRemoteTools(res.tools ?? null);
		setSuggestedTools(res.suggestedInstall ?? []);

		const parsedRemotePath = isRemoteWorkspaceUri(currentCwd) ? parseRemoteWorkspaceUri(currentCwd)?.remotePath : null;
		const targetDir = parsedRemotePath && parsedRemotePath !== "/" ? parsedRemotePath : res.system?.homeDir || "/";
		setRemoteCwd(targetDir);
		setRemoteDraft(targetDir);
		void loadRemoteDir(res.connectionId, targetDir);

		void requestRemoteProfilesWithKeys().then(({ profiles: p, localKeys: keys }) => {
			setProfiles(p);
			setLocalKeys(keys);
		});
	};

	const autoConnectedRef = useRef(false);
	useEffect(() => {
		if (activeTab === "remote") {
			void requestRemoteProfilesWithKeys().then(({ profiles: p, localKeys: keys }) => {
				setProfiles(p);
				setLocalKeys(keys);
				setSshKeyPath((prev) => prev || keys[0] || "");
				if (!autoConnectedRef.current && !connectionId && !connecting && isRemoteWorkspaceUri(currentCwd)) {
					const parsed = parseRemoteWorkspaceUri(currentCwd);
					if (parsed) {
						const matched =
							p.find(
								(item) =>
									item.host === parsed.host &&
									(item.username === parsed.username || !parsed.username) &&
									(item.port === parsed.port || (!parsed.port && item.port === 22)),
							) ||
							p.find((item) => item.host === parsed.host && item.username === parsed.username) ||
							p.find((item) => item.host === parsed.host);
						if (matched) {
							autoConnectedRef.current = true;
							setSshHost(matched.host);
							setSshPort(String(matched.port));
							setSshUser(matched.username);
							setSshAuthType(matched.authType);
							if (matched.privateKeyPath) setSshKeyPath(matched.privateKeyPath);
							void handleConnectAndProbe({
								host: matched.host,
								port: matched.port,
								username: matched.username,
								profileName: matched.name,
								auth:
									matched.authType === "password"
										? { type: "password", password: "" }
										: matched.authType === "key"
											? { type: "key", privateKeyPath: matched.privateKeyPath }
											: { type: "agent" },
							});
						}
					}
				}
			});
		}
	}, [activeTab, currentCwd, connectionId, connecting]); // eslint-disable-line react-hooks/exhaustive-deps

	const handleInstallTool = async (tool: string) => {
		if (!connectionId) return;
		setInstallingTool(true);
		setSshError(null);

		const res = await requestRemoteInstallTools(connectionId, [tool], t);
		setInstallingTool(false);

		if (res.ok) {
			setSuggestedTools((prev) => prev.filter((item) => item !== tool));
			if (remoteTools && tool === "git") {
				setRemoteTools({ ...remoteTools, git: { installed: true, version: t("directoryBrowser.installed") } });
			}
		} else {
			setSshError(res.error || t("directoryBrowser.installToolFailed", { tool }));
		}
	};

	const commitRemote = (targetPath: string) => {
		const port = parseInt(sshPort, 10) || 22;
		const homeDir = remoteSystem?.homeDir || "/";
		let resolved = (targetPath || "").trim() || remoteCwd || "/";
		if (resolved === "~") {
			resolved = homeDir;
		} else if (resolved.startsWith("~/") || resolved.startsWith("~\\")) {
			resolved = `${homeDir.replace(/\/+$/, "")}/${resolved.slice(2).replace(/\\/g, "/")}`;
		}
		const uri = formatRemoteWorkspaceUri(sshUser, sshHost, port, resolved);
		onSelectDirectory(uri, customProjectName);
		onClose();
	};

	const handleCreateRemote = async () => {
		const trimmed = remoteNewName.trim();
		if (!trimmed || !connectionId) return;
		if (mode === "project" && !isValidProjectName(trimmed)) {
			setRemoteCreateError(t("invalidProjectName"));
			return;
		}
		const port = parseInt(sshPort, 10) || 22;
		const base = remoteCwd.replace(/\/+$/, "") || "/";
		const abs = base === "/" ? `/${trimmed}` : `${base}/${trimmed}`;
		const uri = formatRemoteWorkspaceUri(sshUser, sshHost, port, abs);
		setRemoteCreateError(null);
		try {
			await requestJson<{ ok: true; path: string }>("/api/fs/mkdir", {
				body: {
					path: uri,
					cwd: uri,
					lang: typeof document !== "undefined" ? document.documentElement.lang || "zh" : "zh",
				},
			});
			setRemoteNewName("");
			setShowRemoteNew(false);
			setRemoteCreateError(null);
			await loadRemoteDir(connectionId, remoteCwd);
		} catch (err) {
			setRemoteCreateError(err instanceof Error ? err.message : String(err));
		}
	};

	return {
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
		remoteUpPath: parentOf(remoteCwd),
		handleConnectAndProbe,
		loadRemoteDir,
		handleInstallTool,
		commitRemote,
		handleCreateRemote,
	};
}
