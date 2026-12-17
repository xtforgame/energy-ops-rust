import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it} from 'vitest';
import BillReviewGroupField from './BillReviewGroupField';
afterEach(cleanup);
it.each([null,'bill-reviewers','tianneng-reviewers'])('shared bill review without user selection %s',value=>{
 render(<BillReviewGroupField base="/energy" billId={5} value={value} editable onSaved={()=>{}}/>);
 expect(screen.queryByRole('combobox')).toBeNull();
 expect(screen.getByText(/台電、天能共用/)).toBeVisible();
});
