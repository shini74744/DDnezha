import { AtlasLoading } from "@/components/AtlasLoading";
import { preloadableView } from "@/lib/preloadable-view";
import { safeLocalStorage } from "@/lib/storage";
import {AppearanceProvider} from "../../../appearance/site/context";
import {NativeEffects} from "../../../appearance/site/effects";
import {NativeQuote} from "../../../appearance/site/native-layout-widgets";
import { useQuery } from "@tanstack/react-query";
import type React from "react";
import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Route, BrowserRouter as Router, Routes, useMatch } from "react-router-dom";

import { DashCommand } from "./components/DashCommand";
import ErrorBoundary from "./components/ErrorBoundary";
import Footer from "./components/Footer";
import Header, { RefreshToast } from "./components/Header";
import { useBackground } from "./hooks/use-background";
import { useTheme } from "./hooks/use-theme";
import { InjectContext } from "./lib/inject";
import { fetchSetting } from "./lib/nezha-api";
import { cn } from "./lib/utils";
import ErrorPage from "./pages/ErrorPage";
import ServerDetail from "./pages/ServerDetail";
// Let the list commit with the first live snapshot. A lazy Suspense retry
// can be starved by frequent updates on slower devices.
import Server from "./pages/Server";
import { HomeConnecting } from "./components/HomeConnecting";
import { RetainedServerList } from "./components/RetainedServerList";
const { View: CardPreview } = preloadableView(() => import("./pages/CardPreview"));
import {PaperChapter} from "../../../appearance/themes/paper/PaperChapter";

const { View: DoraemonApp } = preloadableView(() => import("../../../appearance/themes/doraemon/App"));
const { View: LinkAtlas } = preloadableView(() => import("@/pages/LinkAtlas"));
const { View: NotFound } = preloadableView(() => import("./pages/NotFound"));

// Route checker component
const RouteChecker: React.FC = () => {
	return <MainApp />;
};

const toError = (error: unknown) => {
	if (!error) return null;
	return error instanceof Error ? error : new Error(String(error));
};

const MainApp: React.FC = () => {
	const isServerList = !!useMatch({ path: "/", end: true });
	const isAtlas = !!useMatch("/link-atlas");
	const { data: settingData, isPending, error } = useQuery({
		queryKey: ["setting"],
		queryFn: () => fetchSetting(),
		refetchOnMount: true,
		refetchOnWindowFocus: true,
		retry: false,
	});
	const { i18n } = useTranslation();
	const { setTheme } = useTheme();
	const [isCustomCodeInjected, setIsCustomCodeInjected] = useState(false);
 const cardPreview = window.parent!==window&&new URLSearchParams(window.location.search).get("card-preview")==="1";
	const { backgroundImage: customBackgroundImage } = useBackground();


	useEffect(() => {
		if (import.meta.env.VITE_THEME_VARIANT !== "paper" && !cardPreview && settingData?.data?.config?.custom_code) {
			InjectContext(settingData?.data?.config?.custom_code);
			setIsCustomCodeInjected(true);
		}
	}, [settingData?.data?.config?.custom_code, cardPreview]);

	// 检测是否强制指定了主题颜色
	const forceTheme =
		// @ts-expect-error ForceTheme is a global variable
		(window.ForceTheme as string) !== "" ? window.ForceTheme : undefined;

	useEffect(() => {
		if (forceTheme === "dark" || forceTheme === "light") {
			setTheme(forceTheme);
		}
	}, [forceTheme, setTheme]);

	useEffect(() => {
  const language = settingData?.data?.config?.language;
  if (language && !safeLocalStorage.getItem("language") && i18n.language !== language) void i18n.changeLanguage(language);
 }, [settingData?.data?.config?.language, i18n]);
	const initialBackendError = !settingData ? toError(error) : null;

	if (import.meta.env.VITE_THEME_VARIANT !== "paper" && !cardPreview && settingData?.data?.config?.custom_code && !isCustomCodeInjected) {
		return null;
	}


	if(cardPreview)return <ErrorBoundary><AppearanceProvider raw={settingData?.data?.config?.appearance_config}><NativeEffects preview/><CardPreview/></AppearanceProvider></ErrorBoundary>;
 const customMobileBackgroundImage =
		window.CustomMobileBackgroundImage !== ""
			? window.CustomMobileBackgroundImage
			: undefined;

	return (
		<ErrorBoundary>
<AppearanceProvider raw={settingData?.data?.config?.appearance_config}>
<NativeEffects atlas={isAtlas} waitingForSettings={isPending}/>
			{/* 固定定位的背景层 */}
			{customBackgroundImage && (
				<div
					className={cn(
						"fixed inset-0 z-0 bg-cover min-h-lvh bg-no-repeat bg-center dark:brightness-75",
						{
							"hidden sm:block": customMobileBackgroundImage,
						},
					)}
					style={{ backgroundImage: `url(${customBackgroundImage})` }}
				/>
			)}
			{customMobileBackgroundImage && (
				<div
					className={cn(
						"fixed inset-0 z-0 bg-cover min-h-lvh bg-no-repeat bg-center sm:hidden dark:brightness-75",
					)}
					style={{ backgroundImage: `url(${customMobileBackgroundImage})` }}
				/>
			)}
			<div
				data-home-layout={isServerList ? "" : undefined}
                data-paper-desk={import.meta.env.VITE_THEME_VARIANT === "paper" ? "" : undefined}
				className={cn("flex min-h-screen w-full flex-col", {
					"bg-background": !customBackgroundImage,
				})}
			>
				<main className="flex z-20 min-h-[calc(100vh-calc(var(--spacing)*16))] flex-1 flex-col gap-4 p-4 md:p-10 md:pt-8">
					<RefreshToast />
					<NativeQuote/>
					<Header />
                    {import.meta.env.VITE_THEME_VARIANT === "paper" && <PaperChapter/>}
					<DashCommand />
					<RetainedServerList active={isServerList}><Suspense fallback={isServerList ? <HomeConnecting language={settingData?.data?.config?.language} pending={isPending} /> : null}><Server backendError={initialBackendError} /></Suspense></RetainedServerList>
					<Routes>
                        <Route path="/link-atlas" element={<Suspense fallback={<AtlasLoading />}><LinkAtlas/></Suspense>}/>
						<Route
							path="/"
							element={null}
						/>
						<Route
							path="/server/:id"
							element={
								<Suspense fallback={null}>
									<ServerDetail />
								</Suspense>
							}
						/>
						<Route path="/error" element={<ErrorPage />} />
						<Route
							path="*"
							element={
								<Suspense fallback={null}>
									<NotFound />
								</Suspense>
							}
						/>
					</Routes>
					<Footer hideNetwork={isAtlas} />
				</main>
			</div>
		</AppearanceProvider>
</ErrorBoundary>
	);
};

// Main App wrapper with router
const App: React.FC = () => {
	return (
		// Commit route changes promptly even while the retained list receives live reports.
		<Router basename={import.meta.env.BASE_URL} useTransitions={false}>
			<ErrorBoundary><Suspense fallback={null}>{import.meta.env.VITE_THEME_VARIANT === "doraemon" ? <DoraemonApp /> : <RouteChecker />}</Suspense></ErrorBoundary>
		</Router>
	);
};

export default App;
