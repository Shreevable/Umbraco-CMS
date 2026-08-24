import { UmbInputMultiUrlElement } from './input-multi-url.element.js';
import type { UmbLinkPickerLink } from '../../link-picker-modal/types.js';
import { UmbDocumentItemStore } from '../../../documents/documents/item/repository/document-item.store.js';
import { UmbDocumentUrlStore } from '../../../documents/documents/url/repository/document-url.store.js';
import { resetMockHandlers, useMockHandlers } from '../../../../../mocks/index.js';
import { aTimeout, expect, fixture, html, oneEvent } from '@open-wc/testing';
import { umbracoPath } from '@umbraco-cms/backoffice/utils';
import {
	UMB_INTERACTION_MEMORY_SCOPE_CONTEXT,
	UmbInteractionMemoriesChangeEvent,
} from '@umbraco-cms/backoffice/interaction-memory';

const { http, HttpResponse } = window.MockServiceWorker;

describe('UmbInputMultiUrlElement', () => {
	let element: UmbInputMultiUrlElement;

	beforeEach(async () => {
		element = await fixture(html`<umb-input-multi-url></umb-input-multi-url>`);
	});

	it('is defined with its own instance', () => {
		expect(element).to.be.instanceOf(UmbInputMultiUrlElement);
	});

	// The link picker modal is opened through a modal route, so it is never a descendant of this
	// element — context is the only channel it can read the memories from.
	describe('interaction memory', () => {
		const memory = {
			unique: 'UmbLinkPickerModal',
			memories: [{ unique: 'location', value: { unique: 'folder-1' } }],
		};

		it('provides itself as the interaction-memory scope for its modals', async () => {
			const scope = (await element.getContext(UMB_INTERACTION_MEMORY_SCOPE_CONTEXT))?.memory;
			expect(scope).to.not.equal(undefined);
		});

		it('makes memories set on the property reachable through the scope', async () => {
			const scope = (await element.getContext(UMB_INTERACTION_MEMORY_SCOPE_CONTEXT))?.memory;
			element.interactionMemories = [memory];
			expect(scope!.getMemory('UmbLinkPickerModal')).to.deep.equal(memory);
		});

		it('drops memories that are no longer present when the property is set again', async () => {
			const scope = (await element.getContext(UMB_INTERACTION_MEMORY_SCOPE_CONTEXT))?.memory;
			element.interactionMemories = [memory];
			element.interactionMemories = [];
			expect(scope!.getMemory('UmbLinkPickerModal')).to.equal(undefined);
		});

		it('dispatches interaction-memories-change and exposes the memory when the scope is written to', async () => {
			const scope = (await element.getContext(UMB_INTERACTION_MEMORY_SCOPE_CONTEXT))?.memory;
			const listener = oneEvent(element, UmbInteractionMemoriesChangeEvent.TYPE);
			scope!.setMemory(memory);
			await listener;
			expect(element.interactionMemories).to.deep.equal([memory]);
		});

		it('does not dispatch interaction-memories-change for memories it was just handed', async () => {
			await element.getContext(UMB_INTERACTION_MEMORY_SCOPE_CONTEXT);
			let dispatched = false;
			element.addEventListener(UmbInteractionMemoriesChangeEvent.TYPE, () => (dispatched = true));
			element.interactionMemories = [memory];
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(dispatched).to.equal(false);
		});
	});

	// Reordering must resolve each document's name/url via one batched request, not one request per item, and
	// must never re-request or blank out items whose data is already resolved.
	describe('resolving document names and urls', () => {
		let nameRequestCount: number;
		let urlRequestCount: number;

		const links: Array<UmbLinkPickerLink> = [
			{ type: 'document', unique: 'doc-1', url: null },
			{ type: 'document', unique: 'doc-2', url: null },
		];

		beforeEach(() => {
			nameRequestCount = 0;
			urlRequestCount = 0;

			// The item/url repositories consume their store as context; a bare fixture doesn't provide one,
			// so requests would otherwise stall forever awaiting a context that never arrives.
			new UmbDocumentItemStore(element);
			new UmbDocumentUrlStore(element);

			useMockHandlers(
				http.get(umbracoPath('/item/document'), ({ request }) => {
					nameRequestCount++;
					const ids = new URL(request.url).searchParams.getAll('id');
					return HttpResponse.json(
						ids.map((id) => ({
							id,
							documentType: { id: 'doctype-1', icon: 'icon-document' },
							variants: [{ id, flags: [], state: 'Draft', name: `Name for ${id}`, culture: null }],
							isTrashed: false,
							isProtected: false,
							hasChildren: false,
							parent: null,
							flags: [],
						})),
					);
				}),
				http.get(umbracoPath('/document/urls'), ({ request }) => {
					urlRequestCount++;
					const ids = new URL(request.url).searchParams.getAll('id');
					return HttpResponse.json(
						ids.map((id) => ({
							id,
							urlInfos: [{ culture: null, url: `/url-for-${id}`, message: null, provider: 'Default', isExternal: false }],
						})),
					);
				}),
			);
		});

		afterEach(() => {
			resetMockHandlers();
		});

		it('resolves all items with one batched request each for names and urls', async () => {
			element.urls = links;
			await aTimeout(20);

			expect(nameRequestCount).to.equal(1);
			expect(urlRequestCount).to.equal(1);
		});

		it('keeps resolved names and urls, and does not re-request, when the list is only reordered', async () => {
			element.urls = links;
			await aTimeout(20);

			// Simulates what the sorter's onChange fires on every drag position change, not just on drop.
			element.urls = [links[1], links[0]];
			await element.updateComplete;

			const renderedNames = [...element.shadowRoot!.querySelectorAll('uui-ref-node')].map((el) => el.getAttribute('name'));
			expect(renderedNames).to.deep.equal(['Name for doc-2', 'Name for doc-1']);

			expect(nameRequestCount).to.equal(1);
			expect(urlRequestCount).to.equal(1);
		});
	});
});
