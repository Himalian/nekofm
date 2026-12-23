import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpFromDot, Loader2, Play, RotateCcw } from 'lucide-react';
import { testMetadataFix, type MetadataFixTestResponse } from '../services/api';
import CopyableInput from '../components/CopyableInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';


export default function RulesPage() {
	const [trackName, setTrackName] = useState('');
	const [artistName, setArtistName] = useState('');
	const [releaseName, setReleaseName] = useState('');
	const [processing, setProcessing] = useState(false);
	const [result, setResult] = useState<MetadataFixTestResponse | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
		};
	}, []);

	const showError = (msg: string) => {
		if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
		setErrorMessage(msg);
		errorTimerRef.current = setTimeout(() => {
			errorTimerRef.current = null;
			setErrorMessage(null);
		}, 3000);
	};

	const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();

		const trimmedTrack = trackName.trim();
		const trimmedArtist = artistName.trim();
		const trimmedRelease = releaseName.trim();

		if (!trimmedTrack || !trimmedArtist) {
			showError('Track name and artist name are required');
			return;
		}

		setProcessing(true);
		setErrorMessage(null);

		try {
			const response = await testMetadataFix({
				track_name: trimmedTrack,
				artist_name: trimmedArtist,
				...(trimmedRelease ? { release_name: trimmedRelease } : {}),
			});
			setResult(response);
			if (response.shouldRetryAsync && response.source === 'none') {
				showError('Query timed out or upstream lookup failed. Please try again.');
			}
		} catch (error) {
			showError(error instanceof Error ? error.message : 'Failed to process metadata');
		} finally {
			setProcessing(false);
		}
	};

	const handleReset = () => {
		setTrackName('');
		setArtistName('');
		setReleaseName('');
		setResult(null);
		setErrorMessage(null);
	};

	const canSubmit = Boolean(trackName.trim() && artistName.trim()) && !processing;
	const hasAnyValue = Boolean(trackName || artistName || releaseName || result);

	const fields = [
		{
			key: 'track',
			label: 'Track Name',
			inputId: 'input-track-name',
			outputId: 'output-track-name',
			inputValue: trackName,
			onInputChange: setTrackName,
			outputValue: result?.output.track_name ?? '',
			copyErrorMessage: 'Failed to copy track name to clipboard',
		},
		{
			key: 'artist',
			label: 'Artist Name',
			inputId: 'input-artist-name',
			outputId: 'output-artist-name',
			inputValue: artistName,
			onInputChange: setArtistName,
			outputValue: result?.output.artist_name ?? '',
			copyErrorMessage: 'Failed to copy artist name to clipboard',
		},
		{
			key: 'release',
			label: 'Release Name',
			inputId: 'input-release-name',
			outputId: 'output-release-name',
			inputValue: releaseName,
			onInputChange: setReleaseName,
			outputValue: result?.output.release_name ?? '',
			copyErrorMessage: 'Failed to copy release name to clipboard',
		},
	];


	const tabOrder = [
		...fields.map((field) => field.inputId),
		...fields.map((field) => field.outputId),
	];

	const handleTabKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, currentId: string) => {
		if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;

		const currentIndex = tabOrder.indexOf(currentId);
		if (currentIndex === -1) return;

		const step = e.shiftKey ? -1 : 1;
		for (let nextIndex = currentIndex + step; nextIndex >= 0 && nextIndex < tabOrder.length; nextIndex += step) {
			const nextElement = document.getElementById(tabOrder[nextIndex]) as HTMLInputElement | null;
			if (nextElement && !nextElement.disabled) {
				e.preventDefault();
				nextElement.focus();
				return;
			}
		}
	};


	return (
		<div>
		<h2 className='text-2xl mb-2'>Test Rules</h2>
			<Table>
				<TableHeader>
					<TableHead>Object</TableHead>
					<TableHead>Original</TableHead>
					<TableHead>Queried</TableHead>
				</TableHeader>
				<TableBody>
					{fields.map(field => <TableRow key={field.key}>
						<TableCell>{field.label}</TableCell>
						<TableCell>
							<Input
								value={field.inputValue}
								onChange={e => { field.onInputChange(e.target.value) }}
								onKeyDown={e => handleTabKeyDown(e, field.inputId)}
								id={field.inputId}
								autoComplete='off'
							/>
						</TableCell>
						<TableCell>
							<CopyableInput
								value={field.outputValue}
								id={field.outputId}
								onKeyDown={e => handleTabKeyDown(e, field.outputId)}
								onError={() => showError(field.copyErrorMessage)}
								className='font-normal'
							/></TableCell>
					</TableRow>)}
				</TableBody>
			</Table>

			<form onSubmit={handleSubmit}>
				<div className='flex flex-row gap-x-5 my-5'>
					<Button type='submit' disabled={processing} aria-busy={processing}>
						{processing ? <Loader2 className='animate-spin' aria-hidden='true' /> : <Play aria-hidden='true' />}
						<p>{processing ? 'Querying...' : 'Query'}</p>
					</Button>
					<Button type='button' onClick={handleReset}><RotateCcw /> <p>Reset</p></Button>
				</div>
			</form>
			{errorMessage && (
				<p role='alert' className='text-sm text-destructive'>
					{errorMessage}
				</p>
			)}
		</div>
	);
}
