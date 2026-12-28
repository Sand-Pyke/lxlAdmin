import { useParams } from 'react-router-dom';
import { useViewer } from '../auth';
import { can } from '../permissions/access';
import Auction from '../components/auction';
export default function AuctionScreen() {
  const { id = '' } = useParams(),
    viewer = useViewer();
  if (!can(viewer, 'draft.view') || !can(viewer, 'draft.control')) return <p>没有竞拍管理权限</p>;
  return <Auction key={id} id={id} admin />;
}
